// The installed standalone app handles Calm-specific actions even when Luma owns
// the Home button. Never use a chooser file's contents as a launch target.
const fs = require('fs'),
  P = require('./paths');
const STOCK = 'com.webos.app.home',
  CALM = 'com.cleanyourtv.calm';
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
function target() {
  return installed() && fs.existsSync(P.DISABLE) ? CALM : STOCK;
}
function isHome(id) {
  return id === STOCK || id === CALM;
}
module.exports = { CALM, STOCK, choice, installed, target, isHome };
