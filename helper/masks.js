// The private details of the native Home's dashboard (native/src/masks.rs) while a paired device may see the screen (preview.js). Only with
// the setting maskPreview: 'on', which is chosen on the TV and nowhere else. DETAILS are the widgets that have some.
// Home shows details only while it holds an id of the list in guard.js, which this part writes down before it hands the data over. So while
// they may be on the screen there is no picture, whoever is in front, and also after a restart of either side. When a device begins to
// look, Home hears of it on the request it holds open (/api/native/wait), draws without the details, and gives the id back once that
// picture is on the screen. Only then one is taken. It gets a new id, and shows them again, after the last device has stopped looking.
//   GET  /api/native/wait?mask=none|<look>       what Home has heard. The answer comes at once when it is something else now: {mask: <look>
//                                                or null}. A Home that does not say it is an older one
//   GET  /api/native/widgets?...&guard=new|<id>  {guard: <id>} comes with the details: they may be shown. guard=no: Home hides them
//   POST /api/native/masks {view: <id>}          they are no longer on the screen
const guards = require('./guard'),
  netcompat = require('./netcompat');

const SETTING = 'maskPreview',
  DETAILS = ['calendar'];
const QUIET_MS = 6000, // the page asks every 2 seconds: after this long without a question a device has stopped
  WAIT_MS = 5000; // for Home, before the answer is "private"

/** @param {any} ctx @param {{profile: () => any, hand: () => void, front: () => boolean}} home */
function create(ctx, home) {
  const guard = guards.create('dashboard-view', ctx),
    now = ctx.steady || ctx.now || netcompat.steady,
    viewers = {}; // {<device>: {at, busy: questions not answered yet}}
  let look = '', // an id while a device looks
    heard = null, // the look Home knows of, '' for none. null: it has not said
    captures = 0,
    timer = null,
    waiting = [];

  const chosen = () => ((home.profile() || {}).config || {})[SETTING] === 'on';
  // Home can have the setting before it is kept here, and what is on the screen counts in any case
  const on = () => chosen() || heard !== null || guard.list().length > 0;
  function changed() {
    waiting.splice(0).forEach(go => go());
  }

  // ---- who looks
  function sweep() {
    clearTimeout(timer);
    const t = now();
    let next = Infinity;
    for (const id of Object.keys(viewers)) {
      const v = viewers[id];
      if (!v.busy && t - v.at >= QUIET_MS) delete viewers[id];
      else if (!v.busy) next = Math.min(next, v.at + QUIET_MS - t);
    }
    // not while a picture is being taken, even if nobody waits for it any more
    if (look && !Object.keys(viewers).length && !captures) {
      look = '';
      home.hand();
    }
    if (next < Infinity) {
      timer = setTimeout(sweep, next);
      if (timer.unref) timer.unref();
    }
  }
  function begin(id) {
    if (!on()) return;
    const v = viewers[id] || (viewers[id] = { at: 0, busy: 0 });
    v.at = now();
    v.busy++;
    if (!look) look = guards.id();
    home.hand();
  }
  function end(id) {
    const v = viewers[id];
    if (!v) return; // it was sent away meanwhile
    v.at = now();
    v.busy = Math.max(0, v.busy - 1);
    sweep();
  }
  // whoever may not look any more, or is gone, does not count from now on
  function only(may) {
    for (const id of Object.keys(viewers)) if (!may(id)) delete viewers[id];
    sweep();
  }

  // ---- before and after a picture
  const settled = () => !on() || (!!look && heard === look);
  async function ready() {
    let over = false;
    const limit = setTimeout(() => ((over = true), changed()), ctx.maskWait || WAIT_MS);
    try {
      while (!over) {
        if (!guard.secret() && settled()) return true;
        // Nobody there to wait for. What is on the list can still be seen beneath another app
        if (heard === null || !home.front()) return !guard.secret();
        await new Promise(go => {
          waiting.push(go);
          if (guard.rest() < Infinity) setTimeout(go, guard.rest() + 1);
        });
      }
      return false;
    } finally {
      clearTimeout(limit);
    }
  }
  // take(): a picture, with everybody's details hidden until it is there
  async function during(take) {
    captures++;
    try {
      return (await ready()) ? await take() : { reason: 'private' };
    } finally {
      captures--;
      sweep();
    }
  }

  // ---- Home
  function listens(url) {
    const m = /[?&]mask=(none|[0-9a-f]{32})(?:&|$)/.exec(url);
    heard = !m ? null : m[1] === 'none' ? '' : m[1];
    changed();
  }
  const news = () => (heard !== null && heard !== look ? { mask: look || null } : null);
  // What goes to Home with the data of the widgets. Written down first, or there is no id and Home hides the details
  function given(url, widgets) {
    const m = /[?&]guard=(new|no|[0-9a-f]{32})(?:&|$)/.exec(url),
      full = DETAILS.filter(k => widgets[k] && widgets[k].data);
    if (!m) {
      // An older Home shows them and never says when they are gone: no pictures until a newer one does, or the TV starts again
      if (full.length && chosen() && guard.list().indexOf('legacy') < 0 && !guard.open('legacy'))
        for (const k of full) widgets[k] = { error: true };
      return {};
    }
    if (guard.list().indexOf(m[1]) >= 0) return { guard: m[1] };
    if (m[1] === 'no' || look || !full.length) return {};
    const id = guards.id();
    return guard.open(id) ? { guard: id } : {};
  }
  function gone(view) {
    const ok = guard.close(view);
    changed();
    return ok ? { ok } : { error: 'private' };
  }
  return {
    begin,
    end,
    only,
    sweep,
    during,
    settled,
    listens,
    news,
    given,
    gone,
    list: guard.list,
    secret: guard.secret,
    generation: guard.generation,
  };
}

module.exports = { create, SETTING };
