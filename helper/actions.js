// Named actions of the native Home: one name for up to six steps, such as a scene of Home Assistant, a picture mode and an app. They are
// made on a paired device (phone.js, permission "settings") and kept in native/actions.json. Home only ever sends the name's id: what is
// carried out is what is kept here.
//   GET  /api/native/actions                    {actions: [{id, version, name, ask, chosen, steps}]}: also the preview. It asks nobody and
//                                               changes nothing. ask: it asks first; chosen: its maker said so. `version` names exactly this
//                                               definition: any change gives another one, and so does an id that was removed and made again
//   POST /api/native/actions {id, confirmed, version}   carry it out, step by step, up to the first that fails: {ok, done} | {error, done, step}
//   POST /api/native/actions {id, confirmed, version, leave: true}   the same from the panel over an app (picker/app): it hears {ok} when the
//                                               action has begun, and closes. A failure opens the panel again
// An action marked "ask" is refused with {error: 'confirm', action} until Home says that the viewer saw the steps and agreed (confirmed:
// true). An action asks unless its maker said otherwise, and then none of its steps does. One that asks and has a scene, a script or the
// screen off needs the version the viewer saw. A version that is no longer the kept one is refused for every action. `action` is what is
// kept now. On a button of the remote (presses.js, '__act.<id>') one that asks opens the panel with its steps, over whatever is on.
// When Home closes the connection, the step that has begun is the last one. Home only does that when it gives up waiting or ends: an app
// opened by a step does not make it.
//   steps: {do: 'ha', id: 'scene.x' | 'script.x', name}   {do: 'picture' | 'sound' | 'sleep', value}   {do: 'screen'}   {do: 'app', id, name}
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  store = require('./store'),
  web = require('./web');
const FILE = () => path.join(P.NATIVE, 'actions.json');
const MOST = 20,
  STEPS = 6,
  CLOSING = 1500, // the panel is gone after this long
  HELD = 700; // two presses closer than this are one
const ENTITY = /^(?:scene|script)\.[a-z0-9_]{1,120}$/,
  APP = /^[\w.\-]{1,120}$/,
  VALUE = /^[\w.\-]{1,40}$/,
  ID = /^[0-9a-f]{12}$/,
  MADE = /^[0-9a-f]{16}$/;

const text = (v, most) =>
  (typeof v === 'string' ? v : '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, most);
function step(s) {
  if (!s || typeof s !== 'object') return null;
  if (s.do === 'ha' && typeof s.id === 'string' && ENTITY.test(s.id)) return { do: 'ha', id: s.id, name: text(s.name, 60) || s.id };
  if (s.do === 'app' && typeof s.id === 'string' && APP.test(s.id)) return { do: 'app', id: s.id, name: text(s.name, 60) || s.id };
  if (['picture', 'sound', 'sleep'].includes(s.do) && typeof s.value === 'string' && VALUE.test(s.value))
    return { do: s.do, value: s.value };
  if (s.do === 'screen') return { do: 'screen' };
  return null;
}
// an action as it is kept, or null when something in it is not known: a step is never left out silently
function checked(a) {
  if (!a || typeof a !== 'object' || !Array.isArray(a.steps) || !a.steps.length || a.steps.length > STEPS) return null;
  const name = text(a.name, 40),
    steps = a.steps.map(step);
  if (!name || steps.some(s => !s)) return null;
  return { id: ID.test(String(a.id)) ? a.id : crypto.randomBytes(6).toString('hex'), name, ask: a.ask !== false, steps };
}
// what the TV or the house does that nobody can see coming, or that a second press does not take back
const sensitive = a => a.steps.some(s => s.do === 'ha' || s.do === 'screen');
const what = a => JSON.stringify([a.id, a.name, a.ask, a.steps]);
// `made` is new with every change (set, below). Actions kept before there was one have the version of their contents
const version = (a, made) =>
  crypto
    .createHash('sha256')
    .update(made + what(a))
    .digest('hex')
    .slice(0, 16);

function create(ctx) {
  const answers = ctx.answers || require('./answers');
  const now = ctx.now || Date.now;
  let running = false;
  // what is in the file; change: to be kept again (store.js). And the actions in it that this version knows
  const file = change => store.read(FILE(), Array.isArray, change) || [];
  const known = raw =>
    raw
      .map(x => {
        const a = checked(x);
        return a && Object.assign(a, MADE.test(String(x.made)) ? { made: x.made } : {});
      })
      .filter(x => x)
      .slice(0, MOST);
  const shown = a => ({
    id: a.id,
    version: version(a, a.made || ''),
    name: a.name,
    ask: a.ask,
    steps: a.steps,
  });
  const list = () => {
    try {
      return known(file()).map(shown);
    } catch (_) {
      return []; // nothing can be carried out while the file cannot be read
    }
  };
  // others: the ones of a newer version, which this one cannot show or carry out. They stay in the file
  function keep(all, others) {
    try {
      if (!fs.existsSync(P.NATIVE)) fs.mkdirSync(P.NATIVE, 0o700);
      store.write(FILE(), JSON.stringify(all.concat(others)));
    } catch (_) {
      return { error: 'space' };
    }
    return { ok: true, actions: all.map(shown) };
  }
  // from a paired device: one action at a time, so two devices do not undo each other's
  function set(b) {
    const a = checked(b);
    if (!a) return { error: 'action' };
    return change(a.id, (all, others) => put(all, others, a));
  }
  // while what is kept cannot be read, nothing is written over it
  function change(id, fn) {
    let raw;
    try {
      raw = file(true);
    } catch (e) {
      console.error('action: actions.json cannot be read: ' + (e.code || e.message));
      return { error: 'unreadable' };
    }
    return fn(
      known(raw),
      raw.filter(x => !!x && x.id !== id && !checked(x))
    );
  }
  function put(all, others, a) {
    const at = all.findIndex(x => x.id === a.id);
    if (at >= 0 && what(all[at]) === what(a)) return { ok: true, actions: all.map(shown) };
    a.made = crypto.randomBytes(8).toString('hex');
    if (at < 0 && all.length >= MOST) return { error: 'actions' };
    if (at < 0) all.push(a);
    else all[at] = a;
    return keep(all, others);
  }
  const drop = id =>
    change(id, (all, others) =>
      keep(
        all.filter(a => a.id !== id),
        others
      )
    );

  // what a step can be, for the page of a paired device. Only this asks Home Assistant for its scenes, and it changes nothing
  async function offers() {
    const quick = ctx.feature('quick'),
      o = /** @type {any} */ ({ picture: [], sound: [], sleep: [], scenes: [], ha: 'none' });
    if (quick) {
      const s = await quick.state().catch(() => ({}));
      for (const k of ['picture', 'sound', 'sleep']) if (s[k]) o[k] = s[k].values;
    }
    if (answers.haReady(answers.haCfg())) {
      try {
        o.scenes = (await answers.haScenes()).slice(0, 300);
        o.ha = 'ok';
      } catch (_) {
        o.ha = 'failed';
      }
    }
    return o;
  }
  async function carryOut(s) {
    if (s.do === 'ha') return answers.haRun(s.id);
    if (s.do === 'app') return ctx.feature('apps').openApp(s.id);
    if (s.do === 'screen') return ctx.feature('quick').screenOff();
    return ctx.feature('quick').set(s.do, s.value);
  }
  // why it cannot be run now, or null
  function refusal(a, b) {
    if (!a) return { error: 'gone' };
    const other = typeof b.version === 'string' ? b.version !== a.version : a.ask && sensitive(a);
    if (other || (a.ask && b.confirmed !== true)) return { error: 'confirm', action: a };
    return running ? { error: 'busy' } : null;
  }
  async function run(b, gone) {
    const a = list().find(x => x.id === b.id),
      no = refusal(a, b);
    if (no) return no;
    running = true;
    let done = 0;
    try {
      for (; done < a.steps.length && !gone(); done++) await carryOut(a.steps[done]);
    } catch (e) {
      // the reason can name something of the house: the log has only which kind of step it was
      console.error('action: step ' + (done + 1) + ' of ' + a.steps.length + ' (' + a.steps[done].do + ') did not work');
      return { error: 'step', done, step: a.steps[done] };
    } finally {
      running = false;
    }
    const all = done === a.steps.length;
    console.log('action: ' + done + (done === 1 ? ' step' : ' steps') + ' done' + (all ? '' : ', then Home was gone'));
    return all ? { ok: true, done } : { error: 'stopped', done };
  }
  // the panel over what is on: the steps and the question, or what went wrong
  const show = (id, more) => ctx.feature('quick').open('act', Object.assign({ act: id }, more));
  // begun without anybody waiting for its end. A step can open an app over the panel, which would look like somebody who left
  function leave(b) {
    const no = refusal(
      list().find(x => x.id === b.id),
      b
    );
    if (no) return no;
    const from = Date.now();
    run(b, () => false)
      .then(async r => {
        if (!r.error) return;
        await new Promise(go => setTimeout(go, Math.max(0, CLOSING - (Date.now() - from)))); // the panel may still be closing
        await show(b.id, { step: r.done + 1 });
      })
      .catch(e => console.error('action: ' + e.message));
    return { ok: true };
  }
  // a button of the remote. While it is held it comes again and again: that is one press
  let last = { id: '', at: 0 };
  async function press(id) {
    const again = last.id === id && now() - last.at < HELD;
    last = { id, at: now() };
    if (again) return;
    const a = list().find(x => x.id === id);
    if (!a || a.ask) return show(id);
    const r = leave({ id, version: a.version });
    if (r.error) return show(id, { busy: true });
  }
  // for the lists of what a button can do
  const names = () => list().map(a => ({ id: a.id, name: a.name }));
  async function handle(req, res, u, body) {
    if (req.method === 'GET') return web.json(res, { actions: list() });
    if (req.method !== 'POST') return web.notFound(res);
    let closed = false;
    if (res.once) res.once('close', () => (closed = true));
    const b = (await body(req)) || {},
      r = b.leave === true ? leave(b) : await run(b, () => closed);
    web.json(res, r, r.error === 'gone' ? 404 : 200);
  }
  return { name: 'actions', paths: ['/api/native/actions'], handle, list, names, press, set, drop, offers };
}

module.exports = { create, checked };
