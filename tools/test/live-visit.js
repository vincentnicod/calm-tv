// One life of Live TV's part of the service, as a process of its own: it knows only what is on the disk, and leaves only what it wrote there.
// live-disk.test.js starts it with what to do as JSON:
//   steps    [method, path, body], ["start"], ["board"] (the dashboard asks), ["wait", ms], ["names"] (the files), ["hold", path, body] (a request
//            whose body does not come yet), ["pairing", address] (the form on the phone, without its port) or ["release"] (now it does, for all of them); the replies are printed as JSON, and it ends at once
//   faults   [{op, file, code, times, after}]: this call of fs fails for this file, so many times (or always), before or after it did its work
//   cut      the process is killed at this change of the disk, before it or after it
// A killed process is not a power cut: what the disk had not written yet is still there.
'use strict';
const fs = /** @type {any} */ (require('fs')),
  path = require('path');
const { fake, call, sleep, req } = require('./lib');

const o = JSON.parse(process.argv[2]);
process.env.CALMTV_LIVE_DIR = o.dir;
let changes = 0,
  refused = 0;
const used = {},
  open = {}; // the names of the open files, for fsync and write
for (const op of ['openSync', 'writeFileSync', 'fsyncSync', 'renameSync', 'unlinkSync', 'readFileSync']) {
  const real = fs[op];
  fs[op] = function () {
    const a = [].slice.call(arguments),
      full = typeof a[0] === 'number' ? open[a[0]] : String(a[0]);
    if (!full || full.indexOf(o.dir) !== 0) return real.apply(fs, a);
    const file = full === o.dir ? '.' : path.basename(op === 'renameSync' ? String(a[1]) : full);
    const f = (o.faults || []).find(x => x.op === op && (!x.file || x.file === file) && x.times !== 0);
    if (f) {
      if (f.times) f.times--;
      refused++;
      if (f.after) real.apply(fs, a);
      throw Object.assign(new Error((f.code || 'EIO') + ': made-up, ' + full), { code: f.code || 'EIO' });
    }
    // opening the folder to flush it changes nothing
    const nr = op !== 'readFileSync' && !(op === 'openSync' && a[1] === 'r') ? ++changes : 0;
    if (nr) used[op + ' ' + file] = true;
    if (nr && nr === o.cut && !o.after) process.kill(process.pid, 'SIGKILL');
    try {
      const r = real.apply(fs, a);
      if (op === 'openSync') open[r] = full;
      return r;
    } finally {
      if (nr && nr === o.cut && o.after) process.kill(process.pid, 'SIGKILL');
    }
  };
}
const said = [];
console.error = (...x) => said.push(x.join(' '));

(async () => {
  let form = null;
  req('web').setupPage = /** @type {any} */ (p => ((form = p), { url: '', code: '', seconds: 1, close() {} }));
  const live = req('live').create({});
  const ctx = { now: Date.now, feature: n => (n === 'live' ? live : null), config: { options: () => ({ liveTv: true }) } };
  const board = req('widgets').create(ctx, { channel: req('widgetsources').create(ctx).channel });
  const out = [],
    held = [];
  const ask = async (method, to, body) => {
    const x = fake(to, method);
    await live.handle(x.req, x.res, to.split('?')[0], body).catch(e => {
      x.res.code = 500;
      x.res.out = JSON.stringify({ error: String(e) });
    });
    return { code: x.res.code, j: x.res.out ? JSON.parse(x.res.out) : null };
  };
  for (const [what, to, body] of o.steps) {
    if (what === 'start') live.start();
    else if (what === 'wait') await sleep(to);
    else if (what === 'pairing') {
      await ask('POST', '/api/live/pair', async () => ({}));
      const fields = { playlist: to.playlistUrl, epg: to.epgUrl };
      try {
        out.push(form.save({ get: k => fields[k] }));
      } catch (e) {
        out.push(e.code ? 'the disk: ' + e.code : e.message);
      }
    } else if (what === 'names') out.push(fs.readdirSync(o.dir).sort().join());
    else if (what === 'hold') {
      let come;
      const later = new Promise(done => (come = () => done(body)));
      held.push([come, ask('POST', to, () => later)]);
    } else if (what === 'release') {
      for (const [come, reply] of held.splice(0)) come(), out.push(await reply);
    } else if (what === 'board') {
      await call(board, '/api/native/widgets?kinds=channel');
      await sleep(5);
      out.push((await call(board, '/api/native/widgets?kinds=channel')).j.widgets.channel);
    } else out.push(await ask(what, to, async () => body || {}));
  }
  fs.writeSync(1, JSON.stringify({ out, changes, refused, said, used: Object.keys(used) }));
  process.exit(0);
})();
