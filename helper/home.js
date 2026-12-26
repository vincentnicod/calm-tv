// The installed standalone app handles Calm-specific actions even when Luma owns
// the Home button. Never use a chooser file's contents as a launch target.
// There are two standalone apps: Classic's page (CALM) and the native Home (NATIVE). The native one
// takes over only when it is the chosen Home, or when it is the only one of the two that is installed.
const fs = require('fs'),
  P = require('./paths');
const STOCK = 'com.webos.app.home',
  CALM = 'com.cleanyourtv.calm',
  NATIVE = 'com.cleanyourtv.calm.native',
  LIVE = 'com.cleanyourtv.live'; // the native Home's Live TV, an app of its own
function choice() {
  try {
    return fs.readFileSync(P.CHOICE, 'utf8').trim();
  } catch (e) {
    return '';
  }
}
function installed() {
  return fs.existsSync(P.CALM_INFO);
}
const nativeInstalled = () => fs.existsSync(P.NATIVE_INFO);
function target() {
  // a chosen Home ends the old takeover, also where an old installer cleared its switch (10-cleanyourtv-home)
  if (choice() === NATIVE && nativeInstalled()) return NATIVE;
  if (!fs.existsSync(P.DISABLE)) return STOCK;
  return installed() ? CALM : nativeInstalled() ? NATIVE : STOCK;
}
// one of our Homes is an app of its own, LG's Home is untouched
const standalone = () => target() !== STOCK;
function isHome(id) {
  return id === STOCK || id === CALM || id === NATIVE;
}
module.exports = { CALM, NATIVE, LIVE, STOCK, choice, installed, nativeInstalled, target, standalone, isHome };

// The manager IPK contains only these three apps (ipk/build.py). The Native
// and Live TV IPKs have their own ownership records in the trial, if any.
// Manager removal never claims a separate package solely from its app ID.
const BUNDLED = ['com.cleanyourtv.manager', 'com.cleanyourtv.picker', 'com.cleanyourtv.notify'];
const APPS = P.APPS;
// is the app in this folder, and the one it says it is
function installedAs(dir, id) {
  try {
    const file = dir + '/' + id + '/appinfo.json';
    return fs.statSync(file).isFile() && JSON.parse(fs.readFileSync(file, 'utf8')).id === id;
  } catch (_) {
    return false;
  }
}
function removalIssue(choiceFile = P.CHOICE, apps = APPS, system = '/usr/palm/applications') {
  // Last-app recovery also uses LG Home when a standalone Home is selected.
  if (!installedAs(system, STOCK)) return 'Could not verify LG Home. Removal stopped.';
  let selected = '';
  try {
    if (!fs.lstatSync(choiceFile).isFile()) return 'Check the Home Chooser file before removal.';
    selected = fs.readFileSync(choiceFile, 'utf8').trim();
  } catch (e) {
    if (e.code !== 'ENOENT') return 'Could not read Home Chooser. Removal stopped.';
  }
  if (!selected || selected === STOCK) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(selected) || BUNDLED.includes(selected))
    return 'Choose a different installed Home in Home Chooser before removal.';
  if (!installedAs(apps, selected) && !installedAs(system, selected))
    return 'The selected Home could not be verified. Choose an installed Home before removal.';
  return null;
}
module.exports.removalIssue = removalIssue;
module.exports.BUNDLED = BUNDLED;
module.exports.APPS = APPS;
module.exports.installedAs = installedAs;

if (require.main === module && process.argv[2] === 'check-removal') {
  const issue = removalIssue();
  if (issue) {
    console.error(issue);
    process.exitCode = 1;
  } else console.log('ready');
}
