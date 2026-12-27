// The Network panel (picker/app, panel "network"), opened from the Switch overlay when its shortcuts are on: how the TV is connected, and
// the VPN when a server was added (helper/vpn.js keeps it; this only turns it on and off). Read from LG's connection manager when the
// panel opens and never before. No address of the TV, the router or a name server leaves this file.
//   GET  /api/network               {link: 'cable'|'wifi'|'none'|'unknown', name, online, vpn: null | {on, state, name}}
//   POST /api/network {vpn: bool}   turn the VPN on or off
const web = require('./web');

const STATUS = 'luna://com.webos.service.connectionmanager/getstatus';

/** @param {any} r the connection manager's answer */
function link(r) {
  const joined = x => !!x && x.state === 'connected',
    out = { link: 'none', name: '', online: false };
  if (!r || r.returnValue === false || (!r.wired && !r.wifi)) return Object.assign(out, { link: 'unknown' });
  const at = joined(r.wired) ? r.wired : joined(r.wifi) ? r.wifi : null;
  if (!at) return out;
  out.link = at === r.wired ? 'cable' : 'wifi';
  if (at === r.wifi && typeof at.ssid === 'string') out.name = at.ssid.replace(/[\u0000-\u001f]/g, '').slice(0, 32);
  out.online = at.onInternet === 'yes' || at.onInternet === true || r.isInternetConnectionAvailable === true;
  return out;
}

function create(ctx) {
  const vpn = () => (ctx.feature && ctx.feature('vpn')) || null;
  async function tunnel() {
    const v = vpn();
    if (!v) return null;
    const s = await v.status();
    if (!s.servers.length) return null;
    const at = s.servers.find(x => x.id === s.server);
    return { on: s.on, state: s.state, name: at ? at.name : '' };
  }
  async function state() {
    const r = await Promise.all([ctx.luna(STATUS, {}), tunnel()]);
    return Object.assign(link(r[0]), { vpn: r[1] });
  }
  async function handle(req, res, u, body) {
    if (req.method === 'GET') return web.json(res, await state());
    if (req.method !== 'POST') return web.notFound(res);
    const b = (await body(req)) || {};
    if (typeof b.vpn !== 'boolean') return web.json(res, { error: 'bad request' }, 400);
    if (!(await tunnel())) return web.json(res, { error: 'add a server first' }, 409);
    try {
      await vpn().turn(b.vpn, 'network panel');
    } catch (e) {
      console.error('network: ' + e.message);
      return web.json(res, { error: 'the VPN did not change' });
    }
    return web.json(res, await state());
  }
  // for the dashboard's widget
  const connection = async () => link(await ctx.luna(STATUS, {}));
  return { name: 'network', paths: ['/api/network'], handle, connection };
}

module.exports = { create, link };
