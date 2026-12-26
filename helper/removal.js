// What uninstall.sh asks while it removes the service. Every answer is one word for something that was looked at; when it cannot be told,
// the answer is an error or "unknown" and uninstall.sh stops. A reply that says "done" counts for nothing here, only what is there after it.
//
// node removal.js last-app            the app the TV opens after a restart must not be one of the manager package's: then it is LG's Home
// node removal.js app ID              stdin: the replies of listApps, and of getAppInfo for this app, for NOBODY and for LG's Home, one after
//                                     the other. installed, files, absent or unknown
// node removal.js reply               stdin: the reply of dev/remove. accepted, refused or none
// node removal.js clean               a removal without --keep-config: everything in the folder and beside it but the programs for a new try
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  home = require('./home'),
  retain = require('./retain');

// what uninstall.sh needs to be run again. They hold no settings, and go last
const PROGRAMS = ['uninstall.sh', 'undo-home.sh', 'jtool.js', 'home.js', 'paths.js', 'removal.js', 'retain.js'];
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Only the exact names of our three apps are ours: Classic, the native Home, Live TV and everything else stay as they are, byte for byte,
 * and so does a file that nobody can read. The other fields are kept.
 * @returns {string} 'changed', 'other', 'unreadable' or 'none'. Throws when it should have changed and could not: then it is as before
 */
function lastApp(at) {
  let file, saved;
  try {
    file = fs.realpathSync(at || P.LASTAPP);
  } catch (e) {
    if (e.code === 'ENOENT') return 'none';
    throw e;
  }
  const raw = fs.readFileSync(file, 'utf8');
  try {
    saved = JSON.parse(raw);
  } catch (_) {
    return 'unreadable';
  }
  if (!isObject(saved) || home.BUNDLED.indexOf(saved.lastAppId) < 0) return 'other';
  saved.lastAppId = home.STOCK;
  const text = JSON.stringify(saved),
    was = fs.statSync(file),
    tmp = file + '.cytv';
  try {
    retain.remove(tmp);
    fs.writeFileSync(tmp, text, { mode: was.mode & 0o777, flag: 'wx' });
    retain.sync(tmp);
    const now = fs.statSync(tmp);
    if (now.uid !== was.uid || now.gid !== was.gid) fs.chownSync(tmp, was.uid, was.gid);
    if ((now.mode & 0o777) !== (was.mode & 0o777)) fs.chmodSync(tmp, was.mode & 0o777);
    if (fs.readFileSync(tmp, 'utf8') !== text) throw new Error('it reads back differently');
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      retain.remove(tmp);
    } catch (_) {}
    throw e;
  }
  return 'changed';
}

/** The JSON replies in a text, in order. Anything else in it makes it unknown. */
function replies(text) {
  const out = [];
  for (const part of String(text).split(/^=====$/m)) {
    try {
      out.push(JSON.parse(part));
    } catch (_) {
      out.push(null);
    }
  }
  return out;
}
// an app that never existed. uninstall.sh asks for it too
const NOBODY = 'com.cleanyourtv.none';
/** How a getAppInfo reply says no, without the app's name in it, or null when it does not say no. */
const refusal = (r, id) => (isObject(r) && r.returnValue === false ? JSON.stringify([r.errorCode, r.errorText]).split(id).join('') : null);
/** Whether a getAppInfo reply says yes, and not for another app. */
const confirms = (r, id) => isObject(r) && r.returnValue === true && ((isObject(r.appInfo) && r.appInfo.id) || r.appId || id) === id;
/**
 * Whether an app is there. The TV's list and its answer about this one app have to agree, and the list has to be a real one, with LG's Home.
 *
 * A no can also mean that the TV is busy or does not let us ask, and we do not know how each webOS says "no such app". So the same TV is asked
 * for an app that never existed and for LG's Home: only when it knows that one, and says no to ours exactly as it does to the one that
 * never existed, the app is not there. Without that proof only an app of which nothing is on the disk either counts as absent: nothing is
 * left to be deleted by hand, and it is the way out for a TV that never gives such an answer (docs/managing.md).
 * @returns {string} 'installed', 'files' (the TV does not know it any more, its folder is still there), 'absent' or 'unknown'
 */
function appState(text, id, apps) {
  const [all, one, none, stock, more] = replies(text);
  const list = isObject(all) && all.returnValue === true && Array.isArray(all.apps) ? all.apps : [];
  if (!list.every(a => isObject(a) && typeof a.id === 'string') || !list.some(a => a.id === home.STOCK)) return 'unknown';
  const listed = list.some(a => a.id === id),
    no = refusal(one, id);
  if (confirms(one, id) || (listed && no)) return 'installed';
  if (listed || (isObject(one) && one.returnValue === true)) return 'unknown';
  const dir = apps || home.APPS;
  const there = f => {
    try {
      return !!fs.lstatSync(f);
    } catch (e) {
      return e.code === 'ENOENT' ? false : null;
    }
  };
  const folder = there(path.join(dir, id));
  const proof =
    no &&
    no === refusal(none, NOBODY) &&
    confirms(stock, home.STOCK) &&
    more === undefined &&
    !/denied|permi|busy|time[d -]*out|unavailable|not running/i.test(no);
  if (proof && folder !== null) return folder ? 'files' : 'absent';
  return folder === false && there(path.join(dir, '..', 'packages', id)) === false ? 'absent' : 'unknown';
}
function removeReply(text) {
  const r = replies(text)[0];
  return !isObject(r) || typeof r.returnValue !== 'boolean' ? 'none' : r.returnValue ? 'accepted' : 'refused';
}

/**
 * Deletes the settings of a removal that keeps none, also what an interrupted one with --keep-config left beside the folder.
 * @returns {string[]} what is still there, in whole or in part
 */
function clean(from) {
  const at = retain.beside(from),
    left = [];
  const drop = f => retain.wipe(f) || left.push(f);
  [at.removed, at.earlier, at.keep, at.old, at.part, at.fresh].forEach(drop);
  for (const n of fs.readdirSync(from)) if (PROGRAMS.indexOf(n) < 0) drop(path.join(from, n));
  return left;
}

// What the manager shows before a removal: names a person knows, and where it is, a file, a folder/ or a key in config.json. Whether it
// stays is not said here, retain.js decides that. A new entry in its lists needs a name here (removal.test.js).
/** @type {Array<[string, string[]]>} */
const KINDS = [
  ['settings', ['config.json']],
  ['voiceKeys', ['config.json:voice.token', 'config.json:voice.llm.key', 'config.json:voice.ha.token']],
  ['usage', ['usage.json']],
  ['native', ['native/profile.json', 'native/profile.json.previous', 'native/copies/']],
  ['actions', ['native/actions.json']],
  ['pictures', ['native/pictures/']],
  ['devices', ['phone/']],
  ['guest', ['native/guest.json']],
  ['calendar', ['native/calendar.json']],
  ['fetched', ['native/widgets-cache.json']],
  ['notifyToken', ['config.json:notifyApi.token']],
  ['live', ['live/']],
  ['vpn', ['vpn/', 'config.json:vpn.server']],
  ['voice', ['voice/']],
];
// apps with a package of their own. A removal leaves them alone
const SEPARATE = [
  ['classic', home.CALM],
  ['native', home.NATIVE],
  ['live', home.LIVE],
  ['luma', 'com.ecklf.luma'],
  ['chooser', 'org.webosbrew.homechooser'],
];
function stays(place) {
  const at = place.split(':');
  if (at[1]) return retain.NOT_KEPT.indexOf(at[1].split('.')[0]) < 0 && stays(at[0]);
  return retain.FILES.indexOf(place) >= 0 || retain.FOLDERS.some(f => f[0] + '/' === place);
}
/** Whether something is at that place now. @returns {boolean | null} null: it cannot be told */
function there(from, place) {
  const at = place.split(':'),
    file = path.join(from, at[0]);
  try {
    if (at[1]) return !!at[1].split('.').reduce((o, k) => (isObject(o) ? o[k] : null), JSON.parse(fs.readFileSync(file, 'utf8')));
    if (!fs.lstatSync(file).isDirectory()) return true;
    // of a folder that stays, only what retain.js takes along
    const kept = retain.FOLDERS.filter(f => f[0] + '/' === place)[0];
    return fs.readdirSync(file).some(n => !kept || kept[1].test(n));
  } catch (e) {
    return e.code === 'ENOENT' ? false : null;
  }
}
/** Why --keep-config would stop before it removes anything, in words for the TV, or null. Room for the copy shows only when it is made. */
function keepIssue(from) {
  try {
    retain.check(from);
    return null;
  } catch (_) {
    return fs.existsSync(retain.beside(from).removed)
      ? 'An earlier removal was not finished, so your settings cannot be kept now.'
      : 'Some of your settings cannot be read, so they cannot be kept.';
  }
}
/**
 * What a removal would leave, for the manager. It only reads, and the answer has no values, paths, names of devices or ids of apps.
 * home: which Home opens afterwards; for a chosen one without Home Chooser nobody can tell. issue: why no removal can start now.
 * kinds: "stays" is for the removal that keeps the settings. id: the same for the same answer, so the service can tell whether what a
 * person confirmed still holds.
 */
function preview(from, choice = P.CHOICE, apps = home.APPS, system = undefined) {
  const chosen = () => {
    try {
      return fs.readFileSync(choice, 'utf8').trim();
    } catch (_) {
      return '';
    }
  };
  const id = chosen(),
    issue = home.removalIssue(choice, apps, system),
    own = SEPARATE.filter(a => a[1] === id)[0],
    separate = SEPARATE.filter(a => home.installedAs(apps, a[1])).map(a => a[0]),
    lg = !id || id === home.STOCK,
    known = !issue && chosen() === id && (lg || separate.indexOf('chooser') >= 0);
  const said = {
    home: !known ? 'unknown' : lg ? 'lg' : own ? own[0] : 'other',
    issue,
    apps: separate,
    keepIssue: keepIssue(from),
    kinds: KINDS.map(k => {
      const seen = k[1].map(p => there(from, p));
      return { id: k[0], stays: k[1].every(stays), there: seen.indexOf(true) >= 0 ? true : seen.indexOf(null) >= 0 ? null : false };
    }),
  };
  return Object.assign(said, { id: crypto.createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 16) });
}

module.exports = { lastApp, appState, NOBODY, removeReply, clean, preview, keepIssue, PROGRAMS, KINDS };

if (require.main === module) {
  const cmd = process.argv[2];
  try {
    if (cmd === 'last-app') console.log(lastApp());
    else if (cmd === 'app') console.log(appState(fs.readFileSync(0, 'utf8'), process.argv[3]));
    else if (cmd === 'reply') console.log(removeReply(fs.readFileSync(0, 'utf8')));
    else if (cmd === 'clean') {
      const left = clean(P.D);
      if (left.length) throw new Error('still there, and it can hold private data: ' + left.join(', '));
      console.log('clean');
    } else throw new Error('usage: removal.js last-app|app ID|reply|clean');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
