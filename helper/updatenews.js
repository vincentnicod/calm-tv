// "Tell me about updates" in the manager: off until somebody chooses daily or weekly. Then the service asks for the latest release that
// often and shows one card for each new version, only while Home is in front. It never downloads or installs an update.
//   D/update-news.json {at: the last check, told: the version it told of}
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  home = require('./home');
const FILE = () => path.join(P.D, 'update-news.json');
const HOUR = 3600000,
  EVERY = { daily: 24 * HOUR, weekly: 7 * 24 * HOUR },
  QUIET_MS = 10 * 60000; // after the service started: the TV has better things to do

function create(ctx, updates) {
  const now = ctx.now || Date.now,
    started = now();
  let busy = false,
    waiting = ''; // found, and Home was not in front yet
  function kept() {
    try {
      const k = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
      return { at: +k.at || 0, told: String(k.told || '') };
    } catch (_) {
      return { at: 0, told: '' };
    }
  }
  function keep(k) {
    try {
      fs.writeFileSync(FILE() + '.tmp', JSON.stringify(k));
      fs.renameSync(FILE() + '.tmp', FILE());
    } catch (_) {}
  }
  // what is on offer, as one text: the same is told once
  function offer() {
    const s = updates.status();
    // a standalone Home is no part of a release
    const launcher = home.standalone() ? null : s.frontend.updateTo;
    if (!s.service.updateTo && !launcher) return '';
    return [s.service.updateTo, launcher, s.release && s.release.build].filter(x => x).join(' ');
  }
  async function tick() {
    const every = EVERY[ctx.config.options().updateNews];
    if (!every) {
      waiting = '';
      return;
    }
    if (busy || now() - started < QUIET_MS) return;
    busy = true;
    try {
      const k = kept();
      // a clock that was wrong when it was written must not stop the checks
      if (k.at > now() || now() - k.at >= every) {
        await updates.check();
        waiting = offer();
        k.at = now();
        keep(k);
      }
      if (!waiting || waiting === k.told || updates.busy()) return;
      const apps = ctx.feature('apps'),
        notify = ctx.feature('notify'),
        front = apps && (await apps.front());
      if (!notify || !front || !home.isHome(front.appId)) return;
      const s = updates.status();
      const r = await notify.show({
        title: 'An update is ready',
        text: 'Version ' + (s.service.updateTo || s.frontend.updateTo) + '. Open CleanYourTV to read what is new and to install it.',
        seconds: 12,
      });
      if (!r || r.returnValue !== true) return;
      keep({ at: k.at, told: waiting });
      waiting = '';
    } finally {
      busy = false;
    }
  }
  return { tick };
}
module.exports = { create };
