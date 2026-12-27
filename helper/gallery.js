// The person's own pictures for the background of the native Home, sent from a paired device (phone.js, permission "settings"). They stay on
// the TV: in native/pictures, for root only, never in a settings file (backup.js) and never sent anywhere but to Home.
// The page has cropped a picture and drawn it again, so nothing of the original file should arrive. That is not trusted: only the parts of a
// JPEG that are needed to draw it are kept here, so no place, camera, date or preview of the whole photo can stay in it.
const crypto = require('crypto'),
  fs = require('fs'),
  path = require('path');
const P = require('./paths');
const MOST = 12,
  MAX = 1500000,
  ID = /^[0-9a-f]{16}$/;
const DIR = () => path.join(P.NATIVE, 'pictures');
const JFIF = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);

// A 16:9 JPEG of at most 1920 x 1080 with its tables, frame and scans only. null: anything else
function plain(b) {
  if (!Buffer.isBuffer(b) || b.length < 100 || b.length > MAX || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.slice(0, 2), JFIF];
  let i = 2,
    frame = false,
    scans = 0;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i++;
    const m = b[i + 1];
    if (m === 0xd9) {
      if (!frame || !scans) return null;
      parts.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(parts); // whatever follows the end is left out
    }
    if (i + 4 > b.length) return null;
    const n = b.readUInt16BE(i + 2);
    let end = i + 2 + n;
    if (n < 2 || end > b.length) return null;
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (frame || n < 11) return null;
      const h = b.readUInt16BE(i + 5),
        w = b.readUInt16BE(i + 7);
      if (b[i + 4] !== 8 || w > 1920 || w < 640 || w * 9 !== h * 16 || (b[i + 9] !== 1 && b[i + 9] !== 3)) return null;
      frame = true;
    } else if (m === 0xda) {
      if (!frame) return null;
      scans++;
      // the drawing itself runs to the next marker
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      if (end + 1 >= b.length) return null;
    } else if (m === 0xee) {
      // Adobe's note says how the colours are stored; only its known form
      if (n !== 14 || b.slice(i + 4, i + 9).toString('latin1') !== 'Adobe') {
        i = end;
        continue;
      }
    } else if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) {
      i = end;
      continue;
    } else if (m !== 0xdb && m !== 0xc4 && m !== 0xdd) return null;
    parts.push(b.slice(i, end));
    i = end;
  }
  return null;
}

const file = id => path.join(DIR(), id + '.jpg');
// oldest first
function list() {
  let names = [];
  try {
    names = fs.readdirSync(DIR());
  } catch (_) {}
  return names
    .filter(f => /\.jpg$/.test(f) && ID.test(f.slice(0, -4)))
    .map(f => ({ id: f.slice(0, -4), at: fs.statSync(path.join(DIR(), f)).mtimeMs }))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    .map(p => p.id);
}
// {id} or {error: 'picture' | 'full' | 'space'}
function add(bytes) {
  const b = plain(bytes);
  if (!b) return { error: 'picture' };
  const id = crypto.createHash('sha256').update(b).digest('hex').slice(0, 16),
    have = list();
  if (have.indexOf(id) >= 0) return { id };
  if (have.length >= MOST) return { error: 'full' };
  try {
    for (const d of [P.NATIVE, DIR()]) if (!fs.existsSync(d)) fs.mkdirSync(d, 0o700);
    fs.writeFileSync(file(id) + '.tmp', b, { mode: 0o600 });
    fs.renameSync(file(id) + '.tmp', file(id));
  } catch (e) {
    try {
      fs.unlinkSync(file(id) + '.tmp');
    } catch (_) {}
    console.log('pictures: not kept: ' + (e.code || e.message));
    return { error: 'space' };
  }
  return { id };
}
function lookup(id) {
  if (!ID.test(String(id))) return { status: 404 };
  try {
    return { status: 200, data: fs.readFileSync(file(id)) };
  } catch (e) {
    return { status: e.code === 'ENOENT' ? 404 : 503 };
  }
}
function read(id) {
  return lookup(id).data || null;
}
function remove(id) {
  if (!ID.test(String(id))) return false;
  try {
    fs.unlinkSync(file(id));
    return true;
  } catch (_) {
    return false;
  }
}
// the setting `pictures` of Home: which ones, whether they are shown, how often the next one comes, and how readable the text has to stay
const EVERY = ['off', 'hour', 'day'],
  CONTRAST = ['soft', 'normal', 'strong'];
function setting(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.show)) return undefined;
  const have = list(),
    show = v.show.filter((id, i) => have.indexOf(id) >= 0 && v.show.indexOf(id) === i);
  return {
    on: v.on !== false,
    show,
    every: EVERY.indexOf(v.every) >= 0 ? v.every : 'day',
    contrast: CONTRAST.indexOf(v.contrast) >= 0 ? v.contrast : 'normal',
  };
}

module.exports = { plain, list, add, read, lookup, remove, setting, MOST, MAX };
