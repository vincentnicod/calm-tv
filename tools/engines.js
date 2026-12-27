// The browser engines of older TVs for tools/oldchrome.js: Chromium 68 (webOS 5) and Chromium 79 (webOS 6), snapshots from Google's
// storage, downloaded once (about 100 MB each). Only the archive is kept in the cache. Every run compares it with its pinned SHA-256
// and unpacks it into a new folder, so a program somebody changed or exchanged in the cache is never started. Then the program has
// to say the version that was asked for. Runs on Node 8. Needs curl and unzip.
'use strict';
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process'),
  crypto = require('crypto');

// rev is the snapshot, sums the SHA-256 of its zip per platform
const ENGINES = [
  {
    name: 'Chromium 68 (webOS 5)',
    major: 68,
    rev: '555668',
    sums: {
      mac: '22374cff2109946143bdabd68b93730d0d09d02fc26e9dc9255008824b8ea13b',
      linux: '4cc31551f7c2d0e6fb37c4678448d2f62fbbf8bd2134f06128f54e21466d4b3c',
    },
  },
  {
    name: 'Chromium 79 (webOS 6)',
    major: 79,
    rev: '706915',
    sums: {
      mac: 'e6b754d211e4ad264c163b5a9e2fda9b2c07ab014402e8ee29e97de620ccefe6',
      linux: '647c9f1a9be953a7bdbcb59ec52fece3ef192945a674443114572e98b56b7e59',
    },
  },
];

// the major version in what a program says of itself ("Chromium 68.0.1.2") or sends as its user agent, 0 when there is none
const major = text => +((/\b(?:Headless)?Chrom(?:e|ium)[ /](\d+)\.\d/.exec(text || '') || [])[1] || 0);

function archive(e, plat, cache) {
  const zip = path.join(cache, 'chrome-' + plat + '-' + e.rev + '.zip');
  if (!fs.existsSync(zip)) {
    if (process.env.CALMTV_OFFLINE)
      throw Object.assign(new Error(e.name + ' is not in the cache, and CALMTV_OFFLINE forbids a download'), { absent: true });
    const url =
      'https://storage.googleapis.com/chromium-browser-snapshots/' +
      (plat === 'mac' ? 'Mac' : 'Linux_x64') +
      '/' +
      e.rev +
      '/chrome-' +
      plat +
      '.zip';
    console.log('downloading ' + url);
    cp.spawnSync('mkdir', ['-p', cache]);
    if (cp.spawnSync('curl', ['-fsSL', url, '-o', zip + '.part'], { stdio: 'inherit' }).status !== 0) {
      // not there is not wrong: absent tells the two apart
      throw Object.assign(new Error(e.name + ' is not in the cache and could not be downloaded'), { absent: true });
    }
    fs.renameSync(zip + '.part', zip);
  }
  const sum = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  if (sum !== e.sums[plat]) {
    fs.unlinkSync(zip);
    throw new Error(zip + ' was not the pinned ' + e.name + ' (another checksum), it is deleted');
  }
  return zip;
}

/** The program of an engine, unpacked into the empty folder `to`, and what it says of itself. Throws unless it is the pinned one. */
function unpack(e, plat, cache, to) {
  const zip = archive(e, plat, cache);
  if (cp.spawnSync('unzip', ['-qo', zip, '-d', to], { stdio: 'inherit' }).status !== 0) throw new Error('unzip failed: ' + zip);
  if (plat === 'mac') cp.spawnSync('xattr', ['-dr', 'com.apple.quarantine', to]);
  const bin =
    plat === 'mac' ? path.join(to, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium') : path.join(to, 'chrome-linux', 'chrome');
  const says = (cp.spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 45000 }).stdout || '').trim();
  if (major(says) !== e.major) throw new Error('this is not ' + e.name + ', it says: ' + (says || 'nothing'));
  return { bin, says };
}
module.exports = { ENGINES, major, unpack };
