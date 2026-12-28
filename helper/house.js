// The "At home" panel (picker/app, panel "house"): a few things of the house, seen and switched over the picture through Home Assistant.
// Only what was chosen on a paired device (phone.js, permission "settings"), eight at most, kept as `house` in config.json. The address and
// the token are the ones of Voice (answers.js) and never leave the service. Off until both are there; asked only while the panel is open.
//   GET  /api/house                 {state: 'ok' | 'off' | 'empty' | 'away' | 'refused', things: [{id, name, kind, live, ...}]}
//                                   off: not connected. empty: nothing chosen. away: no answer. refused: the token is not accepted
//   GET  /api/house?names=1         the same with only the names ({wait: true}), at once: Home Assistant is not asked
//   POST /api/house {id, on}        a light, a switch or a fan; a blind: open; a speaker: plays, or is on when it was off
//   POST /api/house {id, value}     percent: a light's brightness, how far a blind is open, the volume. Or the temperature of the
//                                   heating; between two, the lower one, and the other keeps its distance
//   POST /api/house {id, stop: true}   a blind that moves
//   POST /api/house {id, run: true}   a scene. A script also needs sure: true, the panel asks for a second OK first
//   POST /api/house {open: true}    open the panel, from the manager
//                                   {ok: true} | {error: 'gone' | 'bad request' | 'away' | 'refused' | 'failed'}
// A change says what it should be, never "the other way round": sent twice it does no harm. Locks, alarms, cameras and people are not in
// KINDS, so they can be neither chosen nor reached. What a script does is up to Home Assistant.
// Home Assistant calls blinds, garage doors and gates all "cover". Only one that says it is a blind (BLINDS) counts here. That is asked when
// it is chosen, each time it is shown and right before each change: one without a type, or whose type became another, stays out.
const web = require('./web');

const KINDS = {
  light: 'light',
  switch: 'switch',
  input_boolean: 'switch',
  fan: 'fan',
  climate: 'climate',
  scene: 'scene',
  script: 'script',
  sensor: 'sensor',
  binary_sensor: 'sign',
  cover: 'blind',
  media_player: 'speaker',
};
const BLINDS = ['awning', 'blind', 'curtain', 'shade', 'shutter'];
// what a thing can do: the bits of supported_features
const COVER = { open: 1, close: 2, position: 4, stop: 8 },
  PLAYER = { pause: 1, volume: 4, on: 128, stop: 4096, play: 16384 };
const MOST = 8,
  OFFERED = 3000,
  ENTITY = new RegExp('^(' + Object.keys(KINDS).join('|') + ')\\.[a-z0-9_]{1,120}$');
// what a sign says instead of "on" and "off": the panel has the words
const SAYS = {};
[
  ['open', 'door garage_door opening window'],
  ['wet', 'moisture'],
  ['seen', 'carbon_monoxide gas motion occupancy presence smoke sound tamper vibration'],
  ['low', 'battery'],
  ['linked', 'connectivity'],
  ['unlocked', 'lock'],
  ['problem', 'problem safety'],
].forEach(x => x[1].split(' ').forEach(c => (SAYS[c] = x[0])));
const ASK_MS = 3500,
  DO_MS = 7000;

const text = (v, most) =>
  (typeof v === 'string' ? v : '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, most);
const number = v => (typeof v === 'number' && isFinite(v) ? v : null);
const isId = id => typeof id === 'string' && ENTITY.test(id);
const kindOf = id => KINDS[id.split('.')[0]];

// what is kept, or nothing of what this version does not know
function clean(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : [])
    if (x && isId(x.id) && out.length < MOST && !out.some(o => o.id === x.id)) out.push({ id: x.id, name: text(x.name, 60) || x.id });
  return out;
}

const blind = s => !!s && !!s.attributes && BLINDS.indexOf(s.attributes.device_class) >= 0;
const can = (a, bit) => (number(a.supported_features) & bit) !== 0;
const percent = (o, value, step) => Object.assign(o, { value: Math.max(0, Math.min(100, Math.round(value))), min: 0, max: 100, step });

// a reading as a person would write it: 21.4333333 is 21.4. A moment or a day stays as it is, `when` tells the panel to write it in its language
function reading(now, a) {
  const when = a.device_class === 'timestamp' ? 'time' : a.device_class === 'date' ? 'date' : '';
  if (when && !isNaN(Date.parse(now))) return { text: text(now, 40), when };
  let v = text(now, 40);
  if (/^-?\d+\.\d+$/.test(v)) v = String(+(+v).toFixed(Math.abs(+v) < 1 ? 3 : Math.abs(+v) < 10 ? 2 : 1));
  else if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(v)) v = v.replace(/_/g, ' ');
  return { text: (v + ' ' + text(a.unit_of_measurement, 12)).trim() };
}
const near = v => Math.round(v * 100) / 100;

/** What the panel shows of one thing. @param {{id: string, name: string}} x @param {any} s Home Assistant's state of it, null without one */
function shown(x, s) {
  const kind = kindOf(x.id);
  if (kind === 'blind' && !blind(s)) s = null; // nothing of a garage door is told
  const a = (s && s.attributes) || {},
    now = s ? String(s.state) : 'unavailable',
    known = now !== 'unknown',
    // a radio blind or socket that never answers: nobody knows how it is, and it can be told what to do all the same
    unsure = !known && ['blind', 'light', 'switch', 'fan'].indexOf(kind) >= 0,
    live = now !== 'unavailable' && (known || unsure || kind === 'scene' || kind === 'script');
  const o = /** @type {any} */ ({ id: x.id, name: text(a.friendly_name, 60) || x.name, kind, live });
  if (!live || kind === 'scene' || kind === 'script') return o;
  if (unsure) return Object.assign(o, { unsure }, kind === 'blind' ? { halts: can(a, COVER.stop) } : {});
  if (kind === 'climate') {
    o.now = number(a.current_temperature);
    o.on = now !== 'off';
    if (!o.on) return o; // it can still name a temperature, for when it is on again
    const low = number(a.target_temp_low),
      high = number(a.target_temp_high),
      two = number(a.temperature) === null && low !== null && high !== null && high >= low,
      value = two ? low : number(a.temperature),
      span = two ? near(high - low) : 0,
      step = number(a.target_temp_step),
      min = number(a.min_temp) === null ? 7 : a.min_temp,
      max = near((number(a.max_temp) === null ? 35 : a.max_temp) - span);
    return value === null || max < min ? o : Object.assign(o, { value, min, max, step: step > 0 ? step : 0.5 }, two ? { span } : {});
  }
  if (kind === 'blind') {
    o.on = now !== 'closed'; // open, also partly
    o.moving = now === 'opening' || now === 'closing' ? now : '';
    o.halts = can(a, COVER.stop);
    return can(a, COVER.position) && number(a.current_position) !== null ? percent(o, a.current_position, 10) : o;
  }
  if (kind === 'speaker') {
    o.on = now === 'playing' || now === 'buffering';
    o.off = now === 'off' || now === 'standby';
    o.paused = now === 'paused';
    return !o.off && can(a, PLAYER.volume) && number(a.volume_level) !== null ? percent(o, a.volume_level * 100, 5) : o;
  }
  if (kind === 'sensor') {
    return Object.assign(o, reading(now, a));
  }
  o.on = now === 'on';
  if (kind === 'sign') o.says = (Object.prototype.hasOwnProperty.call(SAYS, a.device_class) && SAYS[a.device_class]) || '';
  if (kind === 'light' && Array.isArray(a.supported_color_modes) && a.supported_color_modes.some(m => m !== 'onoff' && m !== 'unknown')) {
    const b = number(a.brightness);
    o.value = o.on && b !== null ? Math.max(1, Math.min(100, Math.round((b / 255) * 100))) : 0;
  }
  return o;
}
// a percentage is whole; a temperature need not be
const within = (s, v) =>
  s.value !== undefined && number(v) !== null && v >= s.min && v <= s.max && (s.kind === 'climate' || Number.isInteger(v));
const why = e => (e.status === 401 || e.status === 403 ? 'refused' : e.status ? 'failed' : 'away');

function create(ctx) {
  const answers = ctx.answers || require('./answers');
  const list = () => clean(ctx.config.get().house);
  const connected = () => answers.haReady(answers.haCfg());

  let asking = null, // two pages at once are one question
    about = ''; // about these
  function state(names) {
    if (!connected()) return Promise.resolve({ state: 'off', things: [] });
    const kept = list();
    if (!kept.length) return Promise.resolve({ state: 'empty', things: [] });
    if (names)
      return Promise.resolve({
        state: 'ok',
        wait: true,
        things: kept.map(x => ({ id: x.id, name: x.name, kind: kindOf(x.id), live: false })),
      });
    const ids = kept.map(x => x.id).join();
    if (asking && about === ids) return asking;
    about = ids;
    const mine = ask(kept),
      over = () => void (asking === mine && (asking = null));
    asking = mine;
    mine.then(over, over);
    return asking;
  }
  async function ask(kept) {
    let answered = false,
      reason = 'away';
    const things = await Promise.all(
      kept.map(async x => {
        let s = null;
        try {
          s = await answers.haState(x.id, ASK_MS);
          answered = true;
        } catch (e) {
          if (e.status === 404)
            answered = true; // Home Assistant is there, this thing is not any more
          else if (why(e) === 'refused') reason = 'refused';
        }
        return shown(x, s);
      })
    );
    return { state: answered ? 'ok' : reason, things };
  }

  // which service of Home Assistant a request stands for; null when it stands for none
  async function wanted(x, b) {
    const domain = x.id.split('.')[0],
      kind = kindOf(x.id);
    if (kind === 'scene' || kind === 'script')
      return b.run === true && (kind === 'scene' || b.sure === true) ? [domain, 'turn_on', {}] : null;
    if (kind === 'light' || kind === 'switch' || kind === 'fan') {
      if (typeof b.on === 'boolean') return [domain, b.on ? 'turn_on' : 'turn_off', {}];
      if (kind === 'light' && Number.isInteger(b.value) && b.value >= 1 && b.value <= 100)
        return [domain, 'turn_on', { brightness_pct: b.value }];
      return null;
    }
    if (kind === 'sensor' || kind === 'sign') return null;
    // for the others it depends on what they are and can do now
    const now = await answers.haState(x.id, ASK_MS),
      a = now.attributes || {},
      s = shown(x, now);
    if (!s.live) return null;
    if (kind === 'blind') {
      if (b.stop === true) return s.halts ? [domain, 'stop_cover', {}] : null;
      if (typeof b.on === 'boolean')
        return can(a, b.on ? COVER.open : COVER.close) ? [domain, b.on ? 'open_cover' : 'close_cover', {}] : null;
      return within(s, b.value) ? [domain, 'set_cover_position', { position: b.value }] : null;
    }
    if (kind === 'speaker') {
      if (b.on === true && s.off) return can(a, PLAYER.on) ? [domain, 'turn_on', {}] : null;
      if (b.on === true) return can(a, PLAYER.play) ? [domain, 'media_play', {}] : null;
      if (b.on === false)
        return can(a, PLAYER.pause) ? [domain, 'media_pause', {}] : can(a, PLAYER.stop) ? [domain, 'media_stop', {}] : null;
      return within(s, b.value) ? [domain, 'volume_set', { volume_level: b.value / 100 }] : null;
    }
    if (!within(s, b.value)) return null;
    const heat = s.span === undefined ? { temperature: b.value } : { target_temp_low: b.value, target_temp_high: near(b.value + s.span) };
    return [domain, 'set_temperature', heat];
  }
  async function change(b) {
    const x = list().find(o => o.id === b.id);
    if (!x || !connected()) return { error: 'gone' };
    try {
      const w = await wanted(x, b);
      if (!w) return { error: 'bad request' };
      await answers.haService(w[0], w[1], Object.assign({ entity_id: x.id }, w[2]), DO_MS);
      console.log('at home: ' + kindOf(x.id) + ' changed');
      return { ok: true };
    } catch (e) {
      // what it is called and why stay out of the log: both can say something about the house
      console.error('at home: ' + kindOf(x.id) + ' did not change (' + why(e) + ')');
      return { error: why(e) };
    }
  }

  // from a paired device, one thing at a time, so two devices do not undo each other's
  async function edit(b, who) {
    let error = '';
    if (b.do === 'add' && isId(b.id) && kindOf(b.id) === 'blind') {
      try {
        if (!connected() || !blind(await answers.haState(b.id, ASK_MS))) return { error: 'house-kind' };
      } catch (e) {
        return { error: e.status === 404 ? 'house-kind' : 'house-away' };
      }
    }
    const next = ctx.config.update(who, c => {
      const all = clean(c.house),
        at = all.findIndex(o => o.id === b.id);
      if (b.do === 'add') {
        if (!isId(b.id)) error = 'house-kind';
        else if (at < 0 && all.length >= MOST) error = 'house';
        else if (at < 0) all.push({ id: b.id, name: text(b.name, 60) || b.id });
      } else if (at < 0) error = 'gone';
      else if (b.do === 'drop') all.splice(at, 1);
      else if (b.do === 'up' && at > 0) all.splice(at - 1, 0, all.splice(at, 1)[0]);
      if (error) return;
      if (all.length) c.house = all;
      else delete c.house;
    });
    return error ? { error } : { ok: true, house: clean(next.house) };
  }
  // what can be chosen, for the page of a paired device. This asks Home Assistant for everything it has, and changes nothing
  async function offers() {
    if (!connected()) return { ha: 'none', things: [] };
    try {
      const all = await answers.haStates(15000);
      const things = all
        .filter(e => e && isId(e.entity_id) && (kindOf(e.entity_id) !== 'blind' || blind(e)))
        .map(e => ({ id: e.entity_id, name: text((e.attributes || {}).friendly_name, 60) || e.entity_id, kind: kindOf(e.entity_id) }))
        .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
      return { ha: 'ok', things: things.slice(0, OFFERED) };
    } catch (e) {
      return { ha: why(e), things: [] };
    }
  }

  async function handle(req, res, u, body) {
    if (req.method === 'GET') return web.json(res, await state(/[?&]names=1(&|$)/.test(req.url || '')));
    if (req.method !== 'POST') return web.notFound(res);
    const b = (await body(req)) || {};
    if (b.open === true) {
      const quick = ctx.feature('quick'),
        o = quick ? await quick.open('house') : {};
      return web.json(res, o.returnValue === true ? { ok: true } : { error: 'failed' });
    }
    const r = await change(b);
    web.json(res, r, r.error === 'gone' ? 404 : r.error === 'bad request' ? 400 : 200);
  }
  // for the shortcut on Switch (apps.js)
  const available = () => connected() && list().length > 0;
  return { name: 'house', paths: ['/api/house'], handle, state, list, edit, offers, available };
}

module.exports = { create, clean, shown };
