// The folder that the native Home keeps its own files in: data/ next to its program. webOS runs an app that is a program as a user of its own,
// while the folder of its package belongs to root, so Home cannot make it (seen on a C4). This service runs as root and makes it, when Home
// says that it has none. Whose it is comes from the program that runs, never from what was asked. Home alone can read it.
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  home = require('./home');
const PROGRAM = 'calm-home';

/** The user that this program runs as. The TV starts it in a folder of its own (/var/palm/jail/…), so its path there is another one: what
 * counts is that it is the same file. @returns {{uid: number, gid: number} | null} */
function user(program) {
  const file = fs.statSync(program);
  for (const pid of fs.readdirSync(P.PROC)) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const runs = fs.statSync(path.join(P.PROC, pid, 'exe'));
      if (runs.ino !== file.ino || runs.dev !== file.dev) continue;
      const s = fs.readFileSync(path.join(P.PROC, pid, 'status'), 'utf8'),
        id = name => +(new RegExp('^' + name + ':\\s+\\d+\\s+(\\d+)\\s', 'm').exec(s) || [])[1]; // the second one is in force
      if (id('Uid') > 0 && id('Gid') > 0) return { uid: id('Uid'), gid: id('Gid') };
    } catch (_) {} // it just ended
  }
  return null;
}

function create(ctx) {
  const chown = ctx.chown || fs.fchownSync;
  /** True when the folder is there and belongs to Home. */
  return function make() {
    const app = path.join(P.APPS, home.NATIVE),
      data = path.join(app, 'data');
    let fd = -1;
    try {
      const about = fs.lstatSync(app);
      // where others can write, a link could be put in its place at any moment
      if (!about.isDirectory() || about.mode & 0o022 || (about.uid !== 0 && about.uid !== process.getuid())) return false;
      const who = user(path.join(app, PROGRAM));
      if (!who) return false;
      try {
        fs.mkdirSync(data, 0o700);
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      // from here on the opened folder itself, not its name; a link or a file in its place cannot be opened this way
      fd = fs.openSync(data, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      fs.fchmodSync(fd, 0o700);
      chown(fd, who.uid, who.gid);
      return true;
    } catch (e) {
      console.log('native: no folder for Home: ' + (e.code || e.message));
      return false;
    } finally {
      if (fd >= 0) fs.closeSync(fd);
    }
  };
}

module.exports = { create };
