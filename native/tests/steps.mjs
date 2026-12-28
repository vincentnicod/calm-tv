// Plays scripted steps through Classic's own menus and prints what they show, for tests/steps.rs.
// Input on stdin: a list of scenarios. The page's scripts run unchanged on a stand-in document, with the words of tools/corrections.mjs. Replies come from the scenario.
import vm from 'node:vm';
import { OWN_TILE } from './tile.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { overlay } from '../tools/corrections.mjs';
const service = createRequire(import.meta.url)('../../helper/apps.js');
const js = name => readFileSync(new URL('../../app/src/js/' + name + '.js', import.meta.url), 'utf8');
const KEYS = ['dock', 'hidden', 'sort', 'clock', 'topbar', 'tiles', 'hdmi', 'idle', 'night', 'weather', 'place'];

// An element that accepts anything. Only behaviour is compared here, never the page itself.
function element() {
  const known = {
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: { setProperty() {}, removeProperty() {} },
  };
  return new Proxy(function () {}, {
    get: (_, k) =>
      k in known
        ? known[k]
        : k === 'textContent' || k === 'innerHTML'
          ? ''
          : k === 'parentNode'
            ? null
            : k === 'children'
              ? []
              : k === Symbol.toPrimitive
                ? () => ''
                : element(),
    set: (_, k, v) => ((known[k] = v), true),
    apply: () => element(),
  });
}

// Enough of a page for Find: what it writes can be read back.
class Node {
  constructor() {
    this.children = [];
    this.className = '';
    this.text = '';
    const names = () => this.className.split(' ').filter(Boolean);
    this.classList = {
      add: n => names().includes(n) || (this.className += ' ' + n),
      remove: n =>
        (this.className = names()
          .filter(x => x !== n)
          .join(' ')),
      contains: n => names().includes(n),
      toggle: (n, on) => this.classList[on ? 'add' : 'remove'](n),
    };
    this.style = { setProperty() {}, removeProperty() {} };
  }
  set textContent(v) {
    this.children = [];
    this.text = String(v);
  }
  get textContent() {
    return this.text + this.children.map(n => n.textContent).join('');
  }
  set innerHTML(v) {
    this.textContent = '';
  }
  appendChild(n) {
    n.parent = this;
    this.children.push(n);
  }
  remove() {
    this.parent.children = this.parent.children.filter(n => n !== this);
  }
  setAttribute() {}
  all(name) {
    return this.children.flatMap(n => (n.classList.contains(name) ? [n] : []).concat(n.all(name)));
  }
}
/* What Find shows: text, layout, the focused place and its caption, heading, count and results */
function findState(box) {
  if (!box) return null;
  const one = name => (box.all(name)[0] || { textContent: '' }).textContent,
    rows = box.all('cf-row').map(r => r.children),
    results = box.all('cf-result'),
    focus = box.all('cf-focus');
  if (focus.length !== 1) throw Error('Find has ' + focus.length + ' focused places');
  const line = rows.findIndex(r => r.includes(focus[0])),
    count = one('cf-count');
  return {
    query: one('cf-text'),
    keys: rows.map(r => r.map(n => n.textContent)),
    focus: line < 0 ? [5, results.indexOf(focus[0])] : [line, rows[line].indexOf(focus[0])],
    heading: one('cf-heading').slice(0, -count.length || undefined),
    count,
    results: results.map(n => [n.all('cf-name')[0].textContent, (n.all('cf-port')[0] || { textContent: '' }).textContent]),
    empty: one('cf-empty'),
  };
}
const CODES = { Left: 37, Up: 38, Right: 39, Down: 40, OK: 13, Back: 461, Escape: 27, Backspace: 8, Delete: 46 };
const press = name => ({
  key: name,
  keyCode: CODES[name] || (/^[a-z0-9 ]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 229),
});

/* Pinning goes through the service's own code, on settings held in memory and a TV that answers from the scenario. */
async function pinned(c, scene, body) {
  let data = structuredClone(c.cfg);
  const config = {
    get: () => structuredClone(data),
    update: (_, change) => (data = change(data) || data),
  };
  const devices = scene.replies['/api/inputs'][0].devices,
    apps = c.apps.filter(a => !a.input && a.id[0] !== '_');
  const luna = async uri => (uri.endsWith('getAllInputStatus') ? { devices } : { apps: apps.map(a => ({ ...a, folderPath: '' })) });
  const part = service.create({ config, luna, feature: () => null });
  const ask = (path, value) =>
    new Promise(done => {
      const res = { writeHead() {}, setHeader() {}, end: text => done(JSON.parse(text)) };
      part.handle({ method: value ? 'POST' : 'GET' }, res, path, async () => value);
    });
  const reply = await ask('/api/inputs/pin', body);
  c.load = () =>
    ask('/api/apps').then(x => {
      c.apps = x.apps.concat(c.apps.filter(a => a.id[0] === '_'));
      c.cfg = Object.assign(x.config, { theme: c.cfg.theme });
    });
  return reply;
}

async function play(scene) {
  let now = scene.now || Date.UTC(2026, 11, 22, 18, 42);
  const timers = [],
    intervals = [],
    store = new Map(Object.entries(scene.storage || {})),
    replies = structuredClone(scene.replies || {}),
    calls = [];
  let toast = null;
  class Clock extends Date {
    constructor(...a) {
      super(...(a.length ? a : [now]));
    }
    static now() {
      return now;
    }
  }
  const html = { getAttribute: k => (k === 'data-calm-home' ? 'standalone' : null), style: { setProperty() {}, removeProperty() {} } };
  const doc = {
    documentElement: html,
    body: new Node(),
    hidden: false,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => new Node(),
    addEventListener() {},
  };
  const c = vm.createContext({
    document: doc,
    navigator: { userAgent: '', language: scene.locale || 'en-GB' },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    performance: { now: () => now },
    Date: Clock,
    setTimeout: (fn, ms) => timers.push({ fn, at: now + (ms || 0) }),
    clearTimeout: id => id && (timers[id - 1].fn = null),
    setInterval: fn => intervals.push(fn),
    clearInterval: id => id && (intervals[id - 1] = null),
    requestAnimationFrame() {},
    Image: element,
    XMLHttpRequest: element(),
    fetch: () => Promise.reject(Error('offline')),
    console,
  });
  c.window = c;
  for (const name of ['chooser', 'core']) vm.runInContext(js(name), c);
  const clock = js('clock');
  vm.runInContext('var webOSSystem = { locale: ' + JSON.stringify(scene.locale || 'en-GB') + ' };', c);
  vm.runInContext(clock, c);
  // What Home was started for, out of input.js, whose listeners are not wanted here
  vm.runInContext(js('input').match(/function wantInputs\(\) \{[^]*?\n\}\n/)[0], c);
  for (const name of ['config', 'tiles', 'layout', 'menus', 'theme', 'calm', 'vpn', 'find', 'controls']) vm.runInContext(js(name), c);
  Object.assign(c, {
    perfReady: true,
    /* input.js and menus.js variables, without their listeners */
    downEnter: false,
    menuHold: false,
    lastKey: 0,
    lastMove: 0,
    toast: t => (toast = t),
    store() {},
    rebuild() {},
    drawMenu() {},
    tick() {},
    hdmiPaint() {},
    sceneApply() {},
    load() {},
    LIVE: { on: false, enter: guide => calls.push([guide ? 'guide' : 'live']) },
    api(path, body) {
      if (path === '/api/config') return Promise.resolve({ returnValue: true });
      if (path === '/api/inputs/pin') return pinned(c, scene, structuredClone(body));
      calls.push(body ? [path, structuredClone(body)] : [path]);
      const list = replies[path];
      const reply = !list ? undefined : list.length > 1 ? list.shift() : list[0];
      return reply === undefined || reply === null ? Promise.reject(Error('no answer')) : Promise.resolve(structuredClone(reply));
    },
  });
  vm.runInContext(overlay(scene.locale || 'en-GB'), c);
  vm.runInContext(OWN_TILE, c);
  c.closeMenus = () => (c.stack = []);
  c.launch = (id, params, found) => {
    if (found) return calls.push(['found', id]);
    if (id === '__live') return c.LIVE.enter();
    if (id === '__hdmi') return c.hdmiGo();
    calls.push(['launch', id, ...(params ? [params] : [])]);
  };
  // As layout.js does with the service's answer
  const s = scene.snapshot;
  c.apps = s.apps.map(a =>
    a.input ? { id: a.id, title: a.title, input: a.input, off: !!a.off } : { id: a.id, title: a.title, removable: a.removable === true }
  );
  c.cfg = structuredClone(s.config);
  c.cfg.theme = { id: 'classic', name: 'Paysage' };
  c.usage = s.usage || {};
  c.switchAvailable = s.switchAvailable === true;
  c.apps.push({ id: '__hdmi', title: 'HDMI' });
  if (c.liveOn()) c.apps.push({ id: '__live', title: c.t('Live TV') });
  c.TH = { dockN: scene.places, cols: 10 };
  const settle = async () => {
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
  };
  c.refreshInputs();
  await settle();
  calls.length = 0;

  c.RB.draw = () => {};
  // Only what the steps start is played on. Ids stay as they were given out.
  intervals.fill(null);
  const out = [];
  for (const [step, value] of scene.steps) {
    toast = null;
    now += scene.pace || 5000;
    c.RB.el = { parentNode: { removeChild() {} } };
    const menu = c.stack[c.stack.length - 1];
    if (step === 'hold') c.appMenu(c.apps.find(a => a.id === value));
    else if (step === 'button') c.act({ _o: c.shownBar().concat({ action: 'customize' })[value] });
    else if (step === 'button options') c.barMenu(c.shownBar()[value]);
    else if (step === 'action') c.act({ _o: { action: value } });
    else if (step === 'type') {
      if (!c.CalmFind.active()) c.showFind();
      const e = press(value);
      if (!c.findKey(e.keyCode, e)) throw Error('Find has no use for ' + value);
    } else if (step === 'wheel') {
      if (c.CalmFind.active()) c.CalmFind.wheel(value);
    } else if (step === 'phone') c.phoneDispatch(value);
    else if (step === 'find from switch') c.showFind(true);
    else if (step === 'apps') {
      c.apps = structuredClone(value).concat(c.apps.filter(a => a.id[0] === '_'));
      c.refreshInputs();
      c.CalmFind.refresh();
    } else if (step === 'open') c.act({ _a: c.apps.find(a => a.id === value), classList: { add() {}, remove() {} } });
    else if (step === 'back') c.backMenu();
    else if (step === 'running') c.runningMenu();
    else if (step === 'remote') c.RB.key(CODES[value], false);
    else if (step === 'poll') {
      if (c.RB.mode === 'teach') c.RB.check();
    } else if (step === 'leave') {
      c.CalmFind.close();
      c.closeRunningMenu();
      c.refreshVpn(); // as the page does each time it comes back
      c.refreshInputs(); // from load(), at most every two seconds
    } else if (step === 'relaunch') {
      // Played as arriving before Home is in front. The page then reads the inputs twice, native once for both.
      if (value.inputs) c.refreshVpn();
      c.params = JSON.stringify(value);
      vm.runInContext('webOSSystem.launchParams = params', c);
      c.wantInputs();
    } else if (step === 'pick' || step === 'hold row') {
      const at = menu.items.findIndex(i => i.label === value);
      if (at < 0) throw Error(scene.name + ': no row ' + value + ' in ' + menu.items.map(i => i.label));
      menu.idx = at;
      if (step === 'pick') c.pickMenu();
      else menu.items[at].hold();
    } else if (step === 'read inputs') await c.api('/api/inputs').then(c.gotInputs);
    else if (step === 'read vpn') c.refreshVpn();
    else if (step === 'zero') c.zeroKey(value);
    else if (step === 'interval') for (const fn of intervals.slice()) fn && fn();
    else if (step === 'wait') {
      now += value;
      for (const t of timers.slice())
        if (t.fn && t.at <= now) {
          const fn = t.fn;
          t.fn = null;
          fn();
          await settle();
        }
    } else throw Error('Unknown step ' + step);
    await settle();
    const top = c.stack[c.stack.length - 1];
    out.push({
      step: step + ' ' + (typeof value === 'object' ? JSON.stringify(value) : value),
      find: findState(doc.body.children[0]),
      port: +store.get('calmtv.hdmi.last') || 0,
      layout: store.get('calmtv.find.layout') || 'QWERTZ',
      inputs: c.apps.filter(a => a.input).map(a => [a.id, a.title, a.input, !!a.off]),
      remote: c.RB.on
        ? {
            mode: c.RB.mode,
            index: c.RB.idx,
            buttons: c.RB.buttons.map(b => [b.code, c.appName(b.app)]),
            app: c.RB.mode === 'list' ? '' : c.appName(c.RB.app),
            blind: !c.RB.attached,
          }
        : null,
      title: top ? top.title : null,
      index: top ? top.idx : null,
      rows: top ? top.items.map(i => [i.label, i.sub || '', !!i.dim, i.icon || '']) : [],
      depth: c.stack.length,
      vpn: c.vpnText(),
      toast,
      calls: calls.splice(0),
      config: Object.fromEntries(KEYS.filter(k => c.cfg[k] !== undefined).map(k => [k, c.cfg[k]])),
      dock: c.dockIds().map(id => [id, c.title(id)]),
      bar: c.shownBar().map(o => [c.barLabel(o), o.icon]),
    });
  }
  return out;
}

const scenes = JSON.parse(readFileSync(0, 'utf8'));
const results = [];
for (const s of scenes) results.push(await play(s));
console.log(JSON.stringify(results));
