// The launcher's own API: the list of apps with their icons, how often each is used, the inputs, launching, and the launcher's
// settings (dock, hidden apps, sort order, clock, top buttons), and uninstalling an app.
//   GET /api/apps  GET /api/inputs  GET /api/foreground  POST /api/launch {id, params}  POST /api/config {...}  GET /icon/<app id>
//   POST /api/switch/open {fromFind?}  GET /api/switch  (recent destinations for the picker, held in RAM only)
//   POST /api/uninstall {id}  POST /api/power/off  POST /api/inputs/pin {id, on}
// An input pinned to Home is listed with the apps ({id: its input app, title, input: <port>, off: <nothing connected>}); config.json keeps
// them in pinnedInputs, apart from the launcher's own keys. The idea and first version are ibexes' (cleanyourtv-WebOS, pull request 25).
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  web = require('./web'),
  { LAUNCHER_KEYS } = require('./config');

const HALF_LIFE = 30 * 24 * 3600 * 1000; // usage counts halve every 30 days
// the drawn icons the launcher has (app/src/js/calm.js, GLYPHS); '' is the app's own icon
const GLYPHS = ['', 'youtube', 'iptv', 'spotify', 'tv', 'hdmi', 'film', 'music', 'sport'];
const APP_ID = /^[\w.\-]{1,120}$/;
const home = require('./home'),
  PICKER = 'com.cleanyourtv.picker',
  HDMI = /^com\.webos\.app\.hdmi[1-9]\d*$/,
  SYSTEM = /^(com\.(webos|palm|lge)\.|org\.webosports\.)/;
// never offered for uninstalling even when the TV allows it: the Homebrew Channel keeps root and runs the boot scripts, safeupdate and
// appupdateblocker keep LG's firmware updates away (an update can remove root), and ours would remove the launcher
const KEEP =
  /^(com\.webos\.app\.home|com\.ecklf\.luma|org\.webosbrew\.(hbchannel|safeupdate|appupdateblocker|homechooser)|com\.cleanyourtv\..*)$/;
// apps installed in developer mode (Homebrew Channel, ares) are removed through appInstallService's dev/ methods
const DEV_DIR = '/media/developer/apps/';
const isDev = a => String(a.folder || '').indexOf(DEV_DIR) === 0;

function create(ctx) {
  const { config, luna } = ctx;

  // ---- the installed apps. The app manager takes a moment to answer (a luna-send each time), and Home is opened often: after the first
  // answer the list is given at once from memory and asked again in the background when it is older than 5 seconds, so an app installed
  // a moment ago shows up on the next opening of Home ----
  let systemApps = new Set(),
    appCache = null,
    appCacheAt = 0,
    asking = null;
  function askApps(strict) {
    if (!asking)
      asking = luna('luna://com.webos.applicationManager/listApps', {}).then(r => {
        asking = null;
        if (r.returnValue === false || !Array.isArray(r.apps)) return null;
        systemApps = new Set(r.apps.filter(a => a.systemApp === true).map(a => a.id));
        appCache = r.apps
          .filter(a => a.visible !== false && !home.isHome(a.id))
          .map(a => ({
            id: a.id,
            title: a.title,
            systemApp: a.systemApp === true || undefined,
            icon: a.largeIcon || a.icon,
            folder: a.folderPath,
            type: a.type,
            removable: a.removable === true && !KEEP.test(a.id),
          }));
        appCacheAt = Date.now();
        return appCache;
      });
    // Home may paint a cached list during a service outage. A launch needs current confirmation.
    return asking.then(list => list || (strict ? [] : appCache || []));
  }
  async function installed() {
    if (!appCache) return askApps();
    if (Date.now() - appCacheAt > 5000) askApps();
    return appCache;
  }

  // ---- the inputs, read like the apps: the last answer at once, asked again in the background when older than 5 seconds ----
  let inputCache = null,
    inputCacheAt = 0,
    askingInputs = null;
  function askInputs() {
    if (!askingInputs)
      askingInputs = luna('luna://com.webos.service.eim/getAllInputStatus', {}).then(r => {
        askingInputs = null;
        if (Array.isArray(r.devices)) {
          inputCache = r.devices;
          inputCacheAt = Date.now();
        }
        return r;
      });
    return askingInputs;
  }
  function knownInputs() {
    if (!inputCache || Date.now() - inputCacheAt > 5000) askInputs();
    return inputCache || [];
  }
  // the inputs on Home, with the name and state the TV reports now, else what was saved when pinned. Nothing is asked when there are none
  function pinned() {
    const list = (config.get().pinnedInputs || []).filter(p => p && typeof p.id === 'string');
    if (!list.length) return [];
    const now = {};
    for (const d of knownInputs()) if (d.appId) now[d.appId] = d;
    return list.map(p => {
      const d = now[p.id];
      return {
        id: p.id,
        title: (d && d.label) || p.label || 'HDMI ' + p.port,
        input: (d && d.port) || p.port || 0,
        off: d ? !d.hdmiPlugIn : false,
      };
    });
  }
  async function apps() {
    return (await installed()).concat(pinned());
  }
  async function pin(b) {
    const id = String(b.id || ''),
      on = b.on !== false,
      r = await askInputs(),
      d = (r.devices || inputCache || []).find(x => x.appId === id);
    if (on && !d) return [{ error: 'not an input of this TV' }, 404];
    config.update('launcher', c => {
      const list = (c.pinnedInputs || []).filter(p => p && p.id !== id);
      if (on) list.push({ id, label: d.label || '', port: d.port });
      c.pinnedInputs = list.slice(0, 20);
      if (!on && Array.isArray(c.dock)) c.dock = c.dock.filter(i => i !== id);
    });
    return [{ returnValue: true, pinned: on }, 200];
  }

  // ---- usage: which apps get used (foreground changes), with a 30-day half-life ----
  let usage = {};
  try {
    usage = JSON.parse(fs.readFileSync(P.USAGE, 'utf8'));
  } catch (_) {}
  const decayed = (u, now) => u.s * Math.pow(0.5, (now - u.t) / HALF_LIFE);
  function usageScores() {
    const now = Date.now(),
      out = {};
    for (const id in usage) out[id] = Math.round(decayed(usage[id], now) * 1000) / 1000;
    return out;
  }
  let saveTimer = null;
  function bump(id) {
    const now = Date.now(),
      u = usage[id];
    usage[id] = { s: (u ? decayed(u, now) : 0) + 1, t: now };
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        fs.writeFileSync(P.USAGE + '.tmp', JSON.stringify(usage));
        fs.renameSync(P.USAGE + '.tmp', P.USAGE);
      } catch (_) {}
    }, 15000);
  }
  // an app counts as used once it stayed in the foreground for two polls in a row; going back to Home arms it again
  let cand = null,
    streak = 0,
    counted = null;
  async function onForeground(id) {
    if (home.isHome(id)) {
      counted = null;
      cand = id;
      streak = 1;
      return;
    }
    if (!id) return;
    if (id === cand) streak++;
    else {
      cand = id;
      streak = 1;
    }
    if (streak >= 2 && id !== counted) {
      counted = id;
      if ((await apps()).some(a => a.id === id)) bump(id);
    }
  }
  // Switch remembers at most three distinct *previous* destinations. The overlay itself must never displace the app behind it.
  let current = '',
    recent = [],
    launchVersion = 0;
  function eligible(id, c) {
    if (
      !id ||
      !APP_ID.test(id) ||
      KEEP.test(id) ||
      /^(__|org\.webosbrew\.)|(^|\.)(settings|devmode|developer|shell|terminal|hbchannel|safeupdate|appupdateblocker)(\.|$)/i.test(id) ||
      (c.hidden || []).includes(id)
    )
      return false;
    return HDMI.test(id) || (!SYSTEM.test(id) && !systemApps.has(id));
  }
  function canPhoneLaunch(id) {
    return typeof id === 'string' && !HDMI.test(id) && eligible(id, config.get()) && !!appCache && appCache.some(a => a.id === id);
  }
  async function canFindLaunch(id) {
    if (HDMI.test(id)) {
      const inputs = await askInputs(),
        c = config.get();
      const d = (inputs.devices || []).find(item => item.appId === id && item.hdmiPlugIn === true && item.hdmiSignalExist !== false);
      if (!d || !eligible(id, c)) return false;
      const title = ((c.tiles || {})[id] || {}).label || d.label || '';
      return !!title.trim() && !/^hdmi\s*\d+$/i.test(title.trim());
    }
    const list = await askApps(true);
    return list.some(a => a.id === id) && canPhoneLaunch(id);
  }
  function remember(id) {
    if (!id || id === current || id === PICKER || id === 'com.cleanyourtv.notify') return;
    const c = config.get();
    recent = [current]
      .concat(recent)
      .filter(x => x !== id && eligible(x, c))
      .slice(0, 3);
    current = id;
  }

  // Share an in-flight read across the 4 s timer, Home and Switch. Only a timer tick counts toward usage and notifies the VPN.
  // A six-second timeout can span two ticks. A successful launch wins over a foreground read started before its reply.
  const watchers = [];
  let reading = null,
    polling = false;
  function foreground() {
    if (!reading) {
      const version = launchVersion;
      reading = luna('luna://com.webos.applicationManager/getForegroundAppInfo', {}, { wait: 3000, timeout: 6000 })
        .then(r => {
          if (r.returnValue !== false && version === launchVersion) remember(r.appId);
          return r;
        })
        .catch(() => ({ returnValue: false }))
        .then(r => {
          reading = null;
          return r;
        });
    }
    return reading;
  }
  async function pollForeground() {
    if (polling) return;
    polling = true;
    const r = await foreground();
    polling = false;
    if (r.returnValue === false) return;
    const id = r.appId || '';
    onForeground(id);
    watchers.forEach(w => w(id));
  }

  // Use the same warm picker as Quick settings. Else request an on-demand instance, which releases the remote on dismissal.
  let opening = null;
  async function openSwitch(fromFind) {
    if (opening) return opening;
    const ik = ctx.feature && ctx.feature('inputkey');
    const running = ik && ik.mode() === 'overlay' ? luna('luna://com.webos.applicationManager/running', {}) : {};
    const version = launchVersion;
    // Bound the wait *before* launch. Late foreground replies must never open a picker over a newly selected app.
    let timer;
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => resolve(null), 1500);
    });
    opening = Promise.race([Promise.all([running, foreground()]), deadline]).then(result => {
      if (!result || version !== launchVersion || !result[1].appId || result[1].returnValue === false)
        return { returnValue: false, errorText: 'foreground unavailable' };
      const r = result[0];
      const params = { panel: 'switch' };
      if (!Array.isArray(r.running) || !r.running.some(a => (a.id || a.appId) === PICKER)) params.ondemand = true;
      if (fromFind === true) params.fromFind = true;
      return luna('luna://com.webos.applicationManager/launch', { id: PICKER, params });
    });
    try {
      return await opening;
    } finally {
      clearTimeout(timer);
      opening = null;
    }
  }
  function phoneFlag() {
    const phone = ctx.feature && ctx.feature('phone');
    return phone && phone.active && phone.active() ? { phoneRemote: true } : {};
  }
  async function switchData(validate) {
    // Display the warm list immediately, revalidate on OK. Only ask EIM when there was an HDMI port.
    const ids = recent.concat(current);
    const [list, inputs] = await Promise.all([
      ids.some(id => id && !home.isHome(id) && !HDMI.test(id)) ? (validate ? askApps(true) : installed()) : [],
      ids.some(id => HDMI.test(id)) ? askInputs() : {},
    ]);
    const c = config.get();
    function destination(id) {
      if (!eligible(id, c)) return null;
      const look = (c.tiles || {})[id] || {};
      if (HDMI.test(id)) {
        const d = (inputs.devices || []).find(x => x.appId === id && x.hdmiPlugIn === true && x.hdmiSignalExist !== false);
        if (!d) return null;
        return { id, title: look.label || d.label || 'HDMI ' + (d.port || id.slice(-1)), icon: look.icon || 'hdmi' };
      }
      const app = list.find(a => a.id === id);
      return app ? { id, title: look.label || app.title || id, icon: look.icon || '' } : null;
    }
    const items = recent.map(destination).filter(Boolean);
    const active = destination(current);
    return Object.assign({ items, current: active ? active.title : '', home: home.isHome(current) }, phoneFlag());
  }

  // ---- the launcher's settings: only its own keys are replaced; options, keys, theme and the rest stay as they are ----
  function saveLauncherConfig(b) {
    const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 200) : undefined);
    const out = {};
    if (strs(b.dock)) out.dock = strs(b.dock).slice(0, 8);
    if (strs(b.hidden)) out.hidden = strs(b.hidden);
    if (b.sort === 'usage' || b.sort === 'alpha') out.sort = b.sort;
    if (['auto', '24', '12'].includes(b.clock)) out.clock = b.clock;
    if (Array.isArray(b.topbar))
      out.topbar = b.topbar
        .slice(0, 12)
        .filter(o => o && typeof o.label === 'string')
        .map(o => {
          const t = { label: o.label.slice(0, 40), icon: String(o.icon || 'grid').slice(0, 20) };
          if (typeof o.action === 'string') t.action = o.action;
          if (typeof o.app === 'string') t.app = o.app;
          if (o.params && typeof o.params === 'object') t.params = o.params;
          return t;
        });
    // how an app looks: {<app id>: {label, icon}}, a name and a drawn icon chosen in the launcher
    if (b.tiles && typeof b.tiles === 'object' && !Array.isArray(b.tiles)) {
      const tiles = {};
      for (const id of Object.keys(b.tiles).slice(0, 100)) {
        const v = b.tiles[id],
          o = {};
        if (!APP_ID.test(id) || !v || typeof v !== 'object') continue;
        if (typeof v.label === 'string' && v.label.trim()) o.label = v.label.trim().slice(0, 40);
        if (typeof v.icon === 'string' && GLYPHS.indexOf(v.icon) >= 0) o.icon = v.icon;
        if (Object.keys(o).length) tiles[id] = o;
      }
      out.tiles = tiles;
    }
    // the HDMI card: 'auto' (the device that is on) or always one port
    if (b.hdmi === 'auto' || /^[1-8]$/.test(String(b.hdmi))) out.hdmi = String(b.hdmi);
    // the idle screen after 3 or 10 minutes, or off; night mode on or off; the weather's city, or off; the city for the sun's times, or none
    if (['3', '10', 'off'].indexOf(b.idle) >= 0) out.idle = b.idle;
    if (b.night === 'on' || b.night === 'off') out.night = b.night;
    if (b.weather === 'off' || Object.prototype.hasOwnProperty.call(require('./weather').CITIES, b.weather)) out.weather = b.weather;
    if (b.place === 'none' || Object.prototype.hasOwnProperty.call(require('./weather').CITIES, b.place)) out.place = b.place;
    config.update('launcher', c => {
      for (const k of LAUNCHER_KEYS) delete c[k];
      return Object.assign(c, out);
    });
  }

  // what the launcher gets: its settings and the resolved theme, not the secrets (voice, notification token)
  function launcherConfig() {
    const c = config.get();
    delete c.voice;
    delete c.notifyApi;
    delete c.theme;
    const theme = ctx.feature('theme');
    return theme ? Object.assign(c, { theme: theme.resolved() }) : c;
  }

  // LG's own uninstall (what LG's Home does when you delete an app); only apps the TV marks removable, never the ones in KEEP.
  // Resolves [reply, status] for web.json.
  async function uninstall(id) {
    if (!APP_ID.test(id || '')) return [{ error: 'bad id' }, 400];
    const a = (await apps()).find(x => x.id === id);
    if (!a) return [{ error: 'not installed' }, 404];
    if (!a.removable) return [{ error: 'not removable' }, 403];
    const uri = 'luna://com.webos.appInstallService/' + (isDev(a) ? 'dev/remove' : 'remove');
    const r = await luna(uri, { id, subscribe: false }, { wait: 20000 });
    if (r.returnValue === false) return [{ error: r.errorText || 'refused by the TV' }, 502];
    // the app manager lists it for a moment longer: drop it now so Home does not show it again
    if (appCache) appCache = appCache.filter(x => x.id !== id);
    recent = recent.filter(x => x !== id);
    if (current === id) current = '';
    return [{ returnValue: true }, 200];
  }

  async function handle(req, res, u, body) {
    if (u === '/api/apps') {
      const data = { apps: await apps(), config: launcherConfig(), usage: usageScores(), version: ctx.version };
      if (ctx.feature && ctx.feature('inputkey')) data.switchAvailable = true;
      return web.json(res, Object.assign(data, phoneFlag()));
    }
    if (u === '/api/switch/open' && req.method === 'POST') return web.json(res, await openSwitch((await body(req)).fromFind));
    if (u === '/api/switch' && req.method === 'GET') return web.json(res, await switchData());
    if (u === '/api/inputs') return web.json(res, await askInputs());
    if (u === '/api/inputs/pin' && req.method === 'POST') return web.json(res, ...(await pin(await body(req))));
    // the TV off completely (a cold start next time, no Wake-on-LAN), not the remote's standby. A TV going down may never answer
    if (u === '/api/power/off' && req.method === 'POST') {
      const r = await luna('luna://com.webos.service.tvpower/power/shutDown', { reason: 'remoteKey' });
      if (r.returnValue === false && r.errorCode !== undefined) return web.json(res, { error: r.errorText || 'refused by the TV' }, 502);
      return web.json(res, { returnValue: true });
    }
    if (u === '/api/foreground') return web.json(res, await foreground());
    if (u === '/api/launch' && req.method === 'POST') {
      const b = await body(req);
      if (!/^[\w.\-]+$/.test(b.id || '')) return web.json(res, { error: 'bad id' }, 400);
      if (b.fromFind === true && !(await canFindLaunch(b.id)))
        return web.json(res, { returnValue: false, errorText: 'destination unavailable' }, 409);
      if (b.fromSwitch === true && !(await switchData(true)).items.some(a => a.id === b.id))
        return web.json(res, { returnValue: false, errorText: 'destination unavailable' }, 409);
      // Legacy picker requests target LG Home. Only redirect Calm actions, never an
      // intentional visit to unmodified LG Home or a validated Find/Switch destination.
      const p = b.params || {};
      const target = b.id === home.STOCK && !b.fromFind && !b.fromSwitch && (p.calmFind || p.live || p.inputs) ? home.target() : b.id;
      // Stock Home needs LG services. Lift only our own optional blocks before visiting it.
      if (target === home.STOCK && home.target() === home.CALM) await require('./debloat').visitStock();
      const r = await luna('luna://com.webos.applicationManager/launch', {
        id: target,
        params: b.fromSwitch || b.fromFind ? {} : b.params || {},
      });
      if (r.returnValue === true) {
        launchVersion++;
        remember(target);
      }
      return web.json(res, r);
    }
    if (u === '/api/config' && req.method === 'POST') {
      saveLauncherConfig(await body(req));
      return web.json(res, { returnValue: true });
    }
    if (u === '/api/uninstall' && req.method === 'POST') return web.json(res, ...(await uninstall((await body(req)).id)));
    const m = u.match(/^\/icon\/([\w.\-]+)$/);
    if (m) {
      const a = (await apps()).find(x => x.id === m[1]);
      const f = a && a.icon && path.join(a.folder, a.icon);
      if (!f || !path.resolve(f).startsWith(path.resolve(a.folder)) || !fs.existsSync(f)) return web.notFound(res);
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' });
      return fs.createReadStream(f).pipe(res);
    }
    web.notFound(res);
  }

  return {
    name: 'apps',
    paths: [
      '/api/apps',
      '/api/switch',
      '/api/switch/open',
      '/api/inputs',
      '/api/inputs/pin',
      '/api/foreground',
      '/api/launch',
      '/api/config',
      '/api/uninstall',
      '/api/power/off',
    ],
    prefix: '/icon/',
    handle,
    start: () => setInterval(pollForeground, 4000),
    watchForeground: fn => watchers.push(fn),
    apps: installed,
    openSwitch,
    canPhoneLaunch,
  };
}

module.exports = { create };
