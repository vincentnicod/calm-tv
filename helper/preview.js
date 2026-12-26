// A picture of the screen for a paired device that may see it (phone.js, permission "preview"). LG's capture service writes one small
// JPEG, which is read, deleted and sent. Never more than one picture every two seconds, for all devices together, and only while a page
// asks for them. Nothing is taken while a code, a token or a settings page is on screen. When somebody starts to look, the TV says so.
// The private details of the dashboard can be hidden first (masks.js). Films with copy protection stay black: the TV leaves them out
// itself. An answer is {image} or {reason}:
//   private      something on screen is not for others      unsupported  this TV does not give pictures
//   busy         the last one is too recent                 off          the screen is off
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  crypto = require('crypto');
const netcompat = require('./netcompat');

const CAPTURE = 'luna://com.webos.service.capture/executeOneShot',
  FOREGROUND = 'luna://com.webos.applicationManager/getForegroundAppInfo',
  STATE = 'luna://com.webos.service.tvpower/power/getPowerState';
const EVERY_MS = 2000,
  NOTICE_MS = 60000, // looked away for this long: the next look is announced again
  RETRY_MS = 60000, // a TV that refused is not asked all the time
  MAX = 1 << 20;
// the manager shows codes and tokens; settings, accounts, shops and tools can show passwords
const PRIVATE = /^com\.cleanyourtv\.manager$|settings|account|member|password|wallet|payment|login|devmode|developer|terminal|hbchannel/i;
// parts of the service that show a code or a password on Home or in Live TV while something is set up
const SHOWING = ['live', 'vpn', 'native'];

function create(ctx) {
  const now = ctx.steady || ctx.now || netcompat.steady;
  let last = null, // {at, answer}
    taking = null,
    refusedAt = -RETRY_MS;
  const seen = {},
    dir = ctx.tmp || os.tmpdir();
  // a service that was stopped while it took a picture left it there
  try {
    for (const f of fs.readdirSync(dir)) if (/^cytv-[0-9a-f]{32}\.jpg$/.test(f)) fs.unlinkSync(path.join(dir, f));
  } catch (_) {}

  const blocked = () => SHOWING.map(n => ctx.feature(n)).some(f => !!f && !!f.secret && f.secret());
  const generation = () => {
    const native = ctx.feature('native');
    return native && native.generation ? native.generation() : 0;
  };
  const masks = () => (ctx.feature('native') || {}).masks;
  async function foreground() {
    if (blocked()) return null;
    const f = await ctx.luna(FOREGROUND, {});
    if (!f || f.returnValue !== true || typeof f.appId !== 'string' || !f.appId.trim() || PRIVATE.test(f.appId)) return null;
    const native = ctx.feature('native');
    if (f.appId === 'com.cleanyourtv.calm.native' && !(native && native.secret && (!native.masks || native.masks.settled()))) return null;
    return f.appId;
  }
  async function power() {
    const p = await ctx.luna(STATE, {});
    if (!p || p.returnValue !== true || typeof p.state !== 'string' || !p.state.trim()) return 'private';
    if (/off|standby|suspend/i.test(p.state)) return 'off';
    return /^(active|on|screen on)$/i.test(p.state) ? null : 'private';
  }
  async function take() {
    const version = generation();
    const app = await foreground();
    if (!app) return { reason: 'private' };
    const reason = await power();
    if (reason) return { reason };
    if (blocked() || version !== generation()) return { reason: 'private' };
    const file = path.join(dir, 'cytv-' + crypto.randomBytes(16).toString('hex') + '.jpg');
    try {
      const r = await ctx.luna(CAPTURE, { path: file, method: 'DISPLAY', width: 640, height: 360, format: 'JPEG' });
      if (!r || r.returnValue !== true || !fs.existsSync(file)) {
        refusedAt = now();
        return { reason: 'unsupported' };
      }
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size > MAX) return { reason: 'unsupported' };
      const image = fs.readFileSync(file);
      if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8) return { reason: 'unsupported' };
      // the screen may have changed while it was taken
      if ((await foreground()) !== app || (await power()) || blocked() || version !== generation()) return { reason: 'private' };
      return { image, version };
    } finally {
      try {
        fs.unlinkSync(file);
      } catch (_) {}
    }
  }
  // device: {id, name}
  async function get(device) {
    if (now() - refusedAt < RETRY_MS) return { reason: 'unsupported' };
    const m = masks();
    if (!m) return look(device);
    m.begin(device.id);
    try {
      return await look(device, m);
    } finally {
      m.end(device.id);
    }
  }
  async function look(device, m) {
    if (last && now() - last.at < EVERY_MS && !taking) return { reason: 'busy' };
    if (!taking) {
      last = { at: now() };
      taking = (m ? m.during(take) : take()).catch(() => ({ reason: 'unsupported' })).then(r => ((taking = null), r));
    }
    const r = await taking;
    if (r.image) {
      if (blocked() || r.version !== generation()) return { reason: 'private' };
      const before = device.id in seen ? seen[device.id] : -Infinity;
      seen[device.id] = now();
      if (now() - before > NOTICE_MS) {
        console.log('phone: ' + device.name + ' looks at the screen');
        const n = ctx.feature('notify');
        if (n && n.show) n.show({ title: 'Phone remote', text: device.name + ' can see this screen.', seconds: 6 });
      }
    }
    return r;
  }
  // who may still look, or is there no more
  const only = may => masks() && masks().only(may);
  return { get, only };
}

module.exports = { create, PRIVATE };
