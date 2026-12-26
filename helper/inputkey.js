// The remote's Input key (and the learned Voice and Guide keys): keeps the hook in LG's input processes and the key binds up to date
// (inputhook.js), keeps the Inputs picker ready where that works (picker.js), closes the picker when it asks, and writes the mode
// that scripts/inputkey.sh follows. GET /api/log?m=... is the picker's and the overlay apps' small diagnostics channel.
// Remote buttons given to apps (Customise > Remote buttons on Home), config.json "remap": {code: app id}:
//   GET /api/remap                     the buttons, whether the remote can be read, and the last learning
//   POST /api/remap {learn: <app id>}  wait (here, up to 45 s) for the next button press and give that button to the app. The launcher is
//                                      often gone by then: the button still does its own thing once (Netflix opens), so the service saves it
//   POST /api/remap {code, app}        give a button to another app       POST /api/remap {code, remove: true}  give it back to LG
//   POST /api/remap {cancel: true}     stop waiting
const fs = require('fs');
const P = require('./paths'),
  web = require('./web'),
  home = require('./home'),
  picker = require('./picker'),
  presses = require('./presses');

const PICKER = 'com.cleanyourtv.picker';

function create(ctx) {
  const { config, luna, profile } = ctx;
  const inputhook = ctx.inputhook || require('./inputhook');
  let pickerShownAt = 0;

  const keyCode = () => String(config.keys().input || '241');
  // the voice key belongs to us only while voice is installed and on; the Guide key only while Live TV is on and a key was learned
  const voiceKey = () => {
    const v = config.get().voice || {};
    const voice = ctx.feature('voice');
    return v.enabled && voice && voice.installed() ? String(config.keys().voice || '') : '';
  };
  const guideKey = () => (config.options().liveTv !== false ? String(config.keys().guide || '') : '');
  const remap = () => inputhook.cleanRemap(config.get().remap);
  // the buttons CleanYourTV already uses: they are never given to an app
  const ownKeys = () => [on() ? keyCode() : '', voiceKey(), guideKey()].filter(Boolean);
  // an app id, or the Quick settings or Switch panel (scripts/appkey.sh)
  const protectedSwitchKey = code => [keyCode(), String(config.keys().home || ''), '102', '172', '241'].indexOf(code) >= 0;
  const APP = { test: presses.target };
  let learning = null; // {app, state: waiting | saved | taken | failed (not saved) | timeout | unsupported, code, at}
  /** @type {any} */
  let learnT = null,
    /** @type {any} */
    learnEnd = null; // it belongs to one button: the next one gets its own time
  function remapState() {
    const r = remap();
    return {
      buttons: Object.keys(r).map(code => ({ code, app: r[code] })),
      learning: learning ? { app: learning.app, state: learning.state, code: learning.code || '' } : null,
      attached: !!(inputhook.hookInfo && inputhook.hookInfo().attached),
    };
  }
  // one place changes the buttons: their apps (remap) and what else they do (presses.js). The last ten changes can be taken back
  const before = [];
  const snapshot = c => JSON.stringify([c.remap || {}, c.presses || {}]);
  function remember(was) {
    before.push(was);
    if (before.length > 10) before.shift();
  }
  function saveRemap(fn, undoing) {
    let was = '',
      is = '';
    config.update('remote buttons', c => {
      c.remap = inputhook.cleanRemap(c.remap);
      c.presses = presses.clean(c.presses, c.remap);
      was = snapshot(c);
      fn(c.remap, c.presses);
      c.presses = presses.clean(c.presses, c.remap);
      is = snapshot(c);
      if (!Object.keys(c.presses).length) delete c.presses;
    });
    if (was !== is && !undoing) remember(was);
    ensure();
  }
  function undo() {
    if (!before.length) return false;
    const [r, p] = JSON.parse(String(before.pop()));
    saveRemap((remap, more) => {
      for (const o of [remap, more]) for (const k of Object.keys(o)) delete o[k];
      Object.assign(remap, r);
      Object.assign(more, p);
    }, true);
    return true;
  }
  const extra = () => (ctx.feature && ctx.feature('presses')) || null;
  // the binds: without the buttons that belong to the app in front (LG's own use, a device over CEC, Live TV)
  const bound = () => {
    const r = remap(),
      e = extra();
    if (e) for (const code of e.spared()) delete r[code];
    return r;
  };
  function stopLearning(state) {
    clearInterval(learnT);
    clearTimeout(learnEnd);
    learnT = null;
    if (learning && learning.state === 'waiting') learning.state = state;
  }
  function pollLearn() {
    if (!learning || learning.state !== 'waiting') return stopLearning('timeout');
    const s = inputhook.learnState();
    if (s.state === 'got') {
      const code = String(s.code);
      if (
        (learning.app === '__switch' && protectedSwitchKey(code)) ||
        ownKeys().indexOf(code) >= 0 ||
        (inputhook.RESERVED || []).indexOf(+code) >= 0 ||
        (inputhook.foreign && inputhook.foreign(code))
      ) {
        learning.code = code;
        return stopLearning('taken');
      }
      const app = learning.app;
      learning.code = code;
      try {
        saveRemap(r => {
          for (const k of Object.keys(r)) if (r[k] === app && k !== code) delete r[k]; // one button per app
          r[code] = app;
        });
      } catch (e) {
        console.error('remote buttons: button ' + code + ' could not be saved: ' + (e.code || e.message));
        return stopLearning('failed');
      }
      console.log('remote buttons: button ' + code + ' now opens ' + app);
      return stopLearning('saved');
    }
    if (s.state === 'unsupported' || s.state === 'timeout') stopLearning(s.state);
  }
  // overlay, ondemand or launcher: the manager's choice, else this TV's default (tvprofile.js)
  const mode = () => picker.modeOf(config.get().picker || {}, profile.get().pickerMode);
  // with the launcher's list as the target, CleanYourTV has to be the Home: while LG's Home is chosen the key stays with LG
  const on = () => config.options().inputKey && !(mode() === 'launcher' && fs.existsSync(P.DISABLE) && !home.standalone());
  const syncMode = () => {
    try {
      fs.writeFileSync(P.PICKER_MODE, mode() + '\n');
    } catch (_) {}
  };
  const ensure = () => inputhook.ensure(on(), keyCode());

  // the on-demand picker asks to be closed when it is dismissed. Closing from the page does nothing on some builds, so the app
  // manager does it: closeByAppId works on webOS 6, plain close is the fallback
  async function closePicker() {
    const a = await luna('luna://com.webos.applicationManager/closeByAppId', { id: PICKER });
    if (a.returnValue === true) return;
    const b = await luna('luna://com.webos.applicationManager/close', { id: PICKER });
    if (b.returnValue !== true)
      console.error('picker: could not close it (' + (a.errorText || 'closeByAppId failed') + '; ' + (b.errorText || 'close failed') + ')');
  }

  async function handle(req, res, u, body) {
    if (u === '/api/remap') {
      if (req.method !== 'POST') return web.json(res, remapState());
      const b = (await body(req)) || {};
      if (b.cancel) {
        stopLearning('cancelled');
        learning = null;
      } else if (typeof b.learn === 'string') {
        if (!APP.test(b.learn)) return web.json(res, { error: 'bad app id' }, 400);
        if (!(inputhook.hookInfo && inputhook.hookInfo().attached))
          return web.json(res, Object.assign(remapState(), { error: 'unsupported' }));
        if (Object.keys(remap()).length >= 12 && Object.keys(remap()).every(k => remap()[k] !== b.learn))
          return web.json(res, Object.assign(remapState(), { error: 'full' }));
        if (extra()) extra().endTest('other'); // the next press is learned, not tried
        stopLearning('cancelled');
        learning = { app: b.learn, state: 'waiting', at: Date.now() };
        inputhook.startLearn('remap');
        learnT = setInterval(pollLearn, 400);
        learnEnd = setTimeout(() => stopLearning('timeout'), 46000);
      } else if (/^\d{1,4}$/.test(String(b.code || ''))) {
        const code = String(b.code);
        if (b.remove === true)
          saveRemap(r => {
            delete r[code];
          });
        else if (typeof b.app === 'string' && APP.test(b.app) && remap()[code] && !(b.app === '__switch' && protectedSwitchKey(code)))
          saveRemap(r => {
            r[code] = b.app;
          });
        else return web.json(res, { error: 'bad request' }, 400);
      } else return web.json(res, { error: 'bad request' }, 400);
      return web.json(res, remapState());
    }
    const m = decodeURIComponent(req.url.split('m=')[1] || '');
    if (/picker show/.test(m)) pickerShownAt = Date.now();
    if (/picker close/.test(m)) setTimeout(closePicker, 400);
    let up = '';
    try {
      up = fs.readFileSync(P.PROC + '/uptime', 'utf8').split(' ')[0];
    } catch (_) {}
    console.log(up + ' ' + m.slice(0, 300));
    web.json(res, {});
  }

  function start() {
    if (inputhook.setVoiceKey) inputhook.setVoiceKey(voiceKey);
    if (inputhook.setGuideKey) inputhook.setGuideKey(guideKey);
    if (inputhook.setRemap) inputhook.setRemap(bound);
    if (inputhook.setMore) inputhook.setMore(() => (extra() ? extra().more() : []));
    syncMode();
    // bind the key and keep the hook in LG's input processes (they restart now and then)
    setTimeout(ensure, 500);
    setInterval(ensure, 30000);
    // a hidden picker is only kept while the hook attached: without it the key cannot open the picker, which would only hold the remote
    const hookAttached = () => {
      try {
        return !!(inputhook.hookInfo && inputhook.hookInfo().attached);
      } catch (_) {
        return false;
      }
    };
    picker.start(luna, () => config.options().inputKey && mode() === 'overlay' && hookAttached(), {
      get: () => config.get().picker || {},
      set: v => {
        config.update('picker', c => {
          c.picker = v;
        });
        syncMode();
      },
    });
  }

  return {
    name: 'inputkey',
    paths: ['/api/log', '/api/remap'],
    handle,
    start,
    // for the manager
    mode,
    on,
    syncMode,
    ensure,
    pickerShownAt: () => pickerShownAt,
    keyCode,
    // for editor.js: another app for a button that was taught on the TV, or the button given back. New ones are taught there only
    buttons: remap,
    accepts: (next, exactly) => {
      const known = remap(),
        clean = inputhook.cleanRemap(next);
      return Object.keys(next).every(
        code => (exactly || known[code]) && clean[code] === next[code] && !(next[code] === '__switch' && protectedSwitchKey(code))
      );
    },
    // for presses.js
    change: saveRemap,
    undo,
    undoable: () => before.length,
    taken: ownKeys,
    teaching: () => !!learning && learning.state === 'waiting',
    presses: () => presses.clean(config.get().presses, remap()),
    // One phone save can touch both groups. Publish one undo point only after success.
    rememberEdit: (buttons, rules) => remember(snapshot({ remap: buttons, presses: rules })),
    setPresses: (next, exactly, defer) =>
      saveRemap((r, p) => {
        const was = Object.keys(p);
        for (const k of was) delete p[k];
        Object.assign(p, next);
        // new uses: a device over CEC and Live TV keep the button, as when it is set on the TV
        for (const k of Object.keys(p))
          if (was.indexOf(k) < 0 && !exactly && !p[k].apps) p[k] = Object.assign({}, p[k], { apps: presses.defaults(k) });
      }, defer),
    // (`exactly`: as a copy on this TV had them, so also the ones given back since)
    setButtons: (next, exactly, defer) =>
      saveRemap(r => {
        if (exactly) for (const code of Object.keys(next)) if (!r[code]) r[code] = '';
        for (const code of Object.keys(r)) {
          const app = next[code];
          if (!app) delete r[code];
          else if (APP.test(app) && !(app === '__switch' && protectedSwitchKey(code))) r[code] = app;
        }
      }, defer),
  };
}

module.exports = { create };
