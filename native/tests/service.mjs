// Classic's own service parts on a made-up TV, for tests/service.rs. One JSON command a line, one JSON reply a line.
//   {"call": path, "body": …}   a request of Home: the reply, or null when the service answers with a closed connection
//   {"front": id}               another app comes to the front, as the service's own timer sees it
//   {"tv": {…}}                 change the TV: running, apps, devices, refuse (methods that fail), missing (methods it lacks),
//                               blind (the remote cannot be read), pressed (code of a button)
//   {"later": ms}              let the service's clock and its own checks move on
//   {"phone": {…}}             a server file sent from a phone to the VPN page: code, conf, name. The reply is its status code
//   {"tunnel": {…}}            the made-up tunnel: fail (it cannot start), fresh (seconds since the last handshake)
//   {"luna": true}              the TV calls made since the last time, reads left out
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
const load = name => createRequire(import.meta.url)('../../helper/' + name + '.js');
// The VPN keeps its files in a folder of its own. Nothing here opens a tunnel: its script and control socket are stand-ins.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-service-'));
process.env.CYTV_VPN_DIR = path.join(folder, 'vpn');
const tunnel = { fail: false, fresh: 5, socket: path.join(folder, 'wg.sock') };
net
  .createServer(s => {
    let text = '';
    s.on('data', d => {
      text += d;
      if (!text.endsWith('\n\n')) return;
      const at = Math.floor(Date.now() / 1000) - tunnel.fresh;
      s.end(text.startsWith('set=1') ? 'errno=0\n\n' : `last_handshake_time_sec=${at}\nrx_bytes=1\ntx_bytes=1\nerrno=0\n\n`);
    });
  })
  .listen(tunnel.socket)
  .unref();
const PICKER = 'com.cleanyourtv.picker';
const tv = {
  front: 'com.cleanyourtv.calm.native',
  running: [],
  refuse: [],
  missing: [],
  apps: [],
  devices: [],
  blind: false,
  pressed: 0,
  picture: 'filmMaker',
  sound: 'aiSoundPlus',
  sleep: 'off',
};
const OFFER = { picture: ['cinema', 'filmMaker'], sound: ['aiSoundPlus', 'movie'], sleep: ['off', '20', '60'] };
const kind = key => ({ pictureMode: 'picture', soundMode: 'sound', sleepTimer: 'sleep' })[key];
const settings = JSON.parse(process.argv[2] || '{}');
let made = [];
const READS = [
  'listApps',
  'running',
  'getForegroundAppInfo',
  'getAllInputStatus',
  'getAppInfo',
  'getSystemSettings',
  'getSystemSettingDesc',
  'getPowerState',
];
async function luna(uri, p) {
  const name = uri.split('/').pop();
  if (!READS.includes(name)) made.push([name, p]);
  if (tv.missing.includes(name)) return { returnValue: false, errorCode: -1, errorText: 'Unknown method' };
  if (tv.refuse.includes(name)) return { returnValue: false, errorCode: 1, errorText: 'refused' };
  if (name === 'listApps') return { returnValue: true, apps: tv.apps.map(a => ({ folderPath: '', ...a })) };
  if (name === 'running') return { returnValue: true, running: tv.running.map(id => ({ id })) };
  if (name === 'getForegroundAppInfo') return { returnValue: true, appId: tv.front };
  if (name === 'getAllInputStatus') return { returnValue: true, devices: tv.devices };
  if (name === 'getSystemSettings') return { returnValue: true, settings: { [p.keys[0]]: tv[kind(p.keys[0])] } };
  if (name === 'getSystemSettingDesc')
    return { returnValue: true, results: [{ values: { arrayExt: OFFER[kind(p.keys[0])].map(value => ({ value })) } }] };
  if (name === 'setSystemSettings') for (const k of Object.keys(p.settings)) tv[kind(k)] = p.settings[k];
  if (name === 'getPowerState') return { returnValue: true, state: 'Active' };
  if (name === 'launch') {
    if (p.id !== PICKER) tv.front = p.id;
    if (!tv.running.includes(p.id)) tv.running.push(p.id);
  } else if (name === 'closeByAppId' || name === 'close') tv.running = tv.running.filter(id => id !== p.id);
  else if (name === 'remove') tv.apps = tv.apps.filter(a => a.id !== p.id);
  return { returnValue: true };
}
const parts = {};
let clock = Date.now();
const hook = load('inputhook');
const ctx = {
  config: load('config').memory(settings),
  luna,
  version: 'test',
  now: () => clock,
  profile: { get: () => ({ pickerMode: 'overlay' }) },
  inputhook: {
    cleanRemap: hook.cleanRemap,
    RESERVED: hook.RESERVED,
    hookInfo: () => ({ attached: !tv.blind }),
    startLearn: () => (tv.pressed = 0),
    learnState: () => (tv.pressed ? { state: 'got', code: tv.pressed } : { state: 'waiting' }),
    logSize: () => 0,
    events: () => [],
    pressesSince: () => [],
    ensure() {},
  },
  feature: name => parts[name] || null,
  socket: tunnel.socket,
  run: async (_, args) => (tunnel.fail && args[1] === 'start' ? { ok: false, err: 'it broke' } : { ok: true, out: '' }),
  log() {},
};
parts.apps = load('apps').create(ctx);
parts.running = load('running').create(ctx);
parts.inputkey = load('inputkey').create(ctx);
parts.presses = load('presses').create(ctx);
parts.quick = load('quick').create(ctx);
parts.vpn = load('vpn').create(ctx);
// Its progress is shown on the reply channel otherwise
console.log = console.error = () => {};

async function ask(path, body) {
  const part = Object.values(parts).find(f => (f.paths || []).includes(path.split('?')[0]));
  if (!part) throw Error('No part of the service answers ' + path);
  return new Promise((done, failed) => {
    const res = { writeHead() {}, setHeader() {}, end: text => done(JSON.parse(text)) };
    const req = { method: body === undefined ? 'GET' : 'POST', url: path, headers: {} };
    Promise.resolve(part.handle(req, res, path.split('?')[0], async () => body)).catch(failed);
  });
}
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  if (m.end) break;
  let reply = true;
  if (m.call) reply = await ask(m.call, m.body);
  else if (m.front) {
    tv.front = m.front;
    await ask('/api/foreground');
    parts.vpn.foreground(m.front); // the service's timer tells it
    await parts.vpn.apply();
  } else if (m.later) {
    clock += m.later;
    await parts.quick.tick();
  } else if (m.tv) Object.assign(tv, m.tv);
  else if (m.tunnel) Object.assign(tunnel, m.tunnel);
  else if (m.phone) {
    const sent = await fetch('http://127.0.0.1:8770/add', { method: 'POST', body: new URLSearchParams(m.phone) });
    reply = sent.status;
  } else if (m.luna) {
    reply = made;
    made = [];
  }
  process.stdout.write(JSON.stringify(reply) + '\n');
}
fs.rmSync(folder, { recursive: true, force: true });
process.exit(0);
