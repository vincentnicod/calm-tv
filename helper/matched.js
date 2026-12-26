// Do the installed parts belong together? The native Home, its Live TV and this service are packages of their own, so one can be newer than
// another. The Home's package says in parts.json what it was built with (native/package.py):
//   {schema: 1, build, service: the oldest version that has all it needs, live: its Live TV, protocols: {from, to}}
// Nothing is installed or stopped here: the manager says what is missing, and Home leaves out what the service does not offer.
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  { PROTOCOLS } = require('./native'),
  { cmp } = require('./version');
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/,
  BUILD = /^[0-9a-f]{7,40}$/,
  SCHEMA = 1,
  LARGEST = 64 * 1024;

const version = v => (typeof v === 'string' && VERSION.test(v) ? v : '');
/** @returns {{is: 'there' | 'absent' | 'damaged', value: any}} */
function json(f) {
  let text;
  try {
    if (fs.statSync(f).size > LARGEST) return { is: 'damaged', value: {} };
    text = fs.readFileSync(f, 'utf8');
  } catch (e) {
    return { is: e.code === 'ENOENT' ? 'absent' : 'damaged', value: {} };
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return { is: 'there', value };
  } catch (_) {}
  return { is: 'damaged', value: {} };
}
// the commit in a BUILD file, '' without one
function build(f) {
  try {
    const b = fs.readFileSync(f, 'utf8').trim();
    return BUILD.test(b) ? b : '';
  } catch (_) {
    return '';
  }
}
const range = r => !!r && Number.isSafeInteger(r.from) && Number.isSafeInteger(r.to) && r.from > 0 && r.from <= r.to;
// what is wrong with the manifest itself, '' for nothing
function fault(file) {
  const p = file.value;
  if (file.is !== 'there') return file.is;
  if (Number.isSafeInteger(p.schema) && p.schema > SCHEMA) return 'newer';
  const whole =
    p.schema === SCHEMA && version(p.service) && version(p.live) && range(p.protocols) && (p.build === '' || BUILD.test(p.build));
  return whole ? '' : 'incomplete';
}
// Were the files of this service replaced while it was running? Then it is still the earlier one that answers, until a restart.
function replaced(service) {
  const text = f => {
    try {
      return fs.readFileSync(P.D + f, 'utf8');
    } catch (_) {
      return '';
    }
  };
  const v = /^const VERSION = '([^']*)';/m.exec(text('/helper.js')),
    b = text('/BUILD').trim();
  return !!v && (v[1] !== service.version || (BUILD.test(b) ? b : '') !== (service.build || ''));
}
/**
 * @param {{version: string, build?: string}} service this service, the running process
 * @returns null without the native Home, else
 *   {home, build, live, liveBuild, service: {version, build, replaced}, state, why, needs: [{part, have, want}], mixed: [part]}
 *   state: 'match'; 'missing' (it works, without what `needs` names); 'mixed' (the versions fit, but the parts in `mixed` are known to be
 *   of another build); 'incompatible' (Home and the service share no protocol: only the apps,
 *   starting them and the inputs work); 'unknown' (nobody can tell; why: absent, damaged, incomplete or newer, about parts.json, or 'home'
 *   when the Home's own version cannot be read). All of it is about the process that answers; `replaced`: other files wait for a restart
 */
function matched(service) {
  const info = json(P.NATIVE_INFO);
  if (info.is === 'absent') return null;
  const file = json(path.join(path.dirname(P.NATIVE_INFO), 'parts.json')),
    parts = file.value,
    home = version(info.value.version),
    live = version(json(P.LIVE_INFO).value.version),
    why = home ? fault(file) : 'home';
  const out = {
    home,
    build: why ? '' : parts.build,
    live,
    liveBuild: build(path.join(path.dirname(P.LIVE_INFO), 'BUILD')),
    service: { version: service.version, build: service.build || '', replaced: replaced(service) },
    state: 'unknown',
    why,
    needs: [],
    mixed: [],
  };
  if (why) return out;
  const speaks = parts.protocols.from <= PROTOCOLS.to && parts.protocols.to >= PROTOCOLS.from;
  if (cmp(service.version, parts.service) < 0) out.needs.push({ part: 'service', have: service.version, want: parts.service });
  // another version than the one it was built with, also a newer one
  if (live !== parts.live) out.needs.push({ part: 'live', have: live, want: parts.live });
  // a build nobody knows is no other build
  const other = b => !!b && !!out.build && b !== out.build;
  if (other(out.service.build)) out.mixed.push('service');
  if (live && other(out.liveBuild)) out.mixed.push('live');
  out.state = !speaks ? 'incompatible' : out.needs.length ? 'missing' : out.mixed.length ? 'mixed' : 'match';
  return out;
}
module.exports = { matched };
