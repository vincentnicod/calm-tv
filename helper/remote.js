// The buttons of the remote, pressed from the service: LG's own network remote (the one its phone app uses). A button is one short text.
// The TV hands out either a local socket (a C4 with webOS 25: every text behind its length in four bytes) or the address of a WebSocket on
// itself. Nothing here touches the input hook or the Input key's mapper. Only the buttons in BUTTONS and TV can be pressed. The connection
// closes a minute after the last one.
// Not every firmware may offer this to a service: press() then resolves false, and the phone says so.
const fs = require('fs'),
  net = require('net'),
  tls = require('tls'),
  crypto = require('crypto');
const netcompat = require('./netcompat');

const SERVICE = 'luna://com.webos.service.networkinput/getPointerInputSocket';
const IDLE_MS = 60000,
  CONNECT_MS = 4000;
const BUTTONS = {
  volumeup: 'VOLUMEUP',
  volumedown: 'VOLUMEDOWN',
  mute: 'MUTE',
  play: 'PLAY',
  pause: 'PAUSE',
  stop: 'STOP',
  rewind: 'REWIND',
  forward: 'FASTFORWARD',
};
// for a device that may control every app (phone.js, action "tv")
const TV = {
  up: 'UP',
  down: 'DOWN',
  left: 'LEFT',
  right: 'RIGHT',
  ok: 'ENTER',
  back: 'BACK',
  home: 'HOME',
  menu: 'MENU',
  info: 'INFO',
  red: 'RED',
  green: 'GREEN',
  yellow: 'YELLOW',
  blue: 'BLUE',
};
for (let i = 0; i < 10; i++) TV[i] = String(i);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'; // RFC 6455

// one masked frame from us; every text here is short
function frame(opcode, data) {
  const mask = crypto.randomBytes(4),
    out = Buffer.alloc(6 + data.length);
  out[0] = 0x80 | opcode;
  out[1] = 0x80 | data.length;
  mask.copy(out, 2);
  for (let i = 0; i < data.length; i++) out[6 + i] = data[i] ^ mask[i % 4];
  return out;
}

// the same text for the local socket
function packet(data) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length, 0);
  return Buffer.concat([size, data]);
}

// a socket of the TV's own service: nobody else may stand in its place
function ours(file) {
  if (!/^\/[\w\-./]{1,100}$/.test(file)) return false;
  try {
    const s = fs.lstatSync(file);
    return s.isSocket() && (s.uid === 0 || s.uid === process.getuid());
  } catch (_) {
    return false;
  }
}
function local(file) {
  return new Promise(resolve => {
    const s = net.connect(file);
    const timer = setTimeout(() => s.destroy(), CONNECT_MS);
    s.on('error', () => {});
    s.on('close', () => (clearTimeout(timer), resolve(null)));
    s.on('data', () => {});
    s.once('connect', () => (clearTimeout(timer), resolve(s)));
  });
}

function create(ctx) {
  let socket = null,
    wrap = packet,
    opening = null,
    idle = null;
  function close() {
    clearTimeout(idle);
    if (socket) socket.destroy();
    socket = null;
  }
  async function connect() {
    const r = await ctx.luna(SERVICE, {});
    if (typeof r.socketPath === 'string' && r.socketPath[0] === '/') {
      const s = ours(r.socketPath) ? await local(r.socketPath) : null;
      if (!s) return null;
      s.once('close', () => {
        if (socket === s) socket = null;
      });
      wrap = packet;
      return (socket = s);
    }
    let u;
    try {
      u = new netcompat.URL(r.socketPath);
    } catch (_) {
      return null;
    }
    // always this TV itself, whatever address it gives
    if (!/^wss?:$/.test(u.protocol) || !/^\/[\w\-./]{1,200}$/.test(u.pathname)) return null;
    const secure = u.protocol === 'wss:',
      port = +u.port || (secure ? 3001 : 3000),
      host = '127.0.0.1';
    return new Promise(resolve => {
      const key = crypto.randomBytes(16).toString('base64');
      const s = secure ? tls.connect({ host, port, rejectUnauthorized: false }) : net.connect({ host, port });
      const timer = setTimeout(() => fail(), CONNECT_MS);
      let head = '';
      function fail() {
        clearTimeout(timer);
        s.destroy();
        if (socket === s) socket = null;
        resolve(null);
      }
      s.on('error', fail);
      s.on('close', fail);
      s.once(secure ? 'secureConnect' : 'connect', () =>
        s.write(
          `GET ${u.pathname} HTTP/1.1\r\nHost: ${host}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
        )
      );
      function greeting(d) {
        head += d.toString('latin1');
        if (head.length > 4096) return fail();
        if (head.indexOf('\r\n\r\n') < 0) return;
        const want = crypto
          .createHash('sha1')
          .update(key + GUID)
          .digest('base64');
        const got = (/\r\nsec-websocket-accept:\s*(\S+)/i.exec(head) || [])[1];
        if (!/^HTTP\/1\.1 101 /.test(head) || got !== want) return fail();
        clearTimeout(timer);
        s.removeListener('data', greeting);
        // the TV says nothing we need: answer a ping, leave on a close
        s.on('data', b => {
          if ((b[0] & 15) === 9) s.write(frame(10, b.slice(2, 2 + Math.min(b[1] & 127, 100))));
          if ((b[0] & 15) === 8) s.destroy();
        });
        wrap = data => frame(1, data);
        socket = s;
        resolve(s);
      }
      s.on('data', greeting);
    });
  }
  // press a button of BUTTONS, or of TV with wide. Resolves whether the TV was given it
  async function press(name, wide) {
    const map = wide === true ? TV : BUTTONS;
    if (!own(map, name)) return false;
    if (!socket) {
      if (!opening) opening = connect().then(s => ((opening = null), s));
      await opening;
    }
    if (!socket) return false;
    clearTimeout(idle);
    idle = setTimeout(close, IDLE_MS);
    if (idle.unref) idle.unref();
    return socket.write(wrap(Buffer.from('type:button\nname:' + map[name] + '\n\n'))) || true;
  }
  return { press, close };
}

module.exports = { create, BUTTONS, TV };
