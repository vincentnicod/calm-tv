// The files a part of the service keeps for itself. Reading: only a missing file means that there is nothing yet. Writing: all of it or nothing.
const fs = require('fs'),
  path = require('path');
const { setAside } = require('./retain');

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * What is in the file; undefined when it is not there, or damaged: no JSON, or good(what is in it) is false. While the disk does not let us
 * read it, this throws: whoever wrote it again would replace what is there.
 * @param {string} file @param {(v: any) => boolean} good
 * @param {boolean} [change] it is read to be written again: a damaged one then stays beside it, as <file>.damaged
 */
function read(file, good, change) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    const v = JSON.parse(text);
    if (good(v)) return v;
  } catch (_) {}
  if (change) console.error(path.basename(file) + ' is damaged. It stays as ' + setAside(path.dirname(file), path.basename(file)));
  return undefined;
}

/**
 * Beside the file, for root only from the first moment, and flushed to the disk before it takes the file's place: a power cut leaves the one
 * before or the new one, never an empty one. Takes some milliseconds, so not for what is written all the time.
 */
function write(file, data) {
  const tmp = file + '.tmp';
  const drop = () => {
    try {
      fs.unlinkSync(tmp);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  };
  drop(); // one that was left behind keeps the rights it has
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      drop();
    } catch (_) {}
    throw e;
  }
}

module.exports = { read, write, isObject };
