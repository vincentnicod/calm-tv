// Every service request and every text of Classic's Home (app/src/js) against the native Home: each one is in native/src, or listed here
// with the reason why not. And every request of the native Home is answered by a part of the service. Run by tests/service.rs. One line
// per check, exit 1 when one failed. What the controls do is compared step by step in tests/steps.*.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const root = new URL('../../', import.meta.url);
const require = createRequire(import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const list = (dir, ext) => fs.readdirSync(new URL(dir, root), { recursive: true }).filter(f => f.endsWith(ext));
let failed = 0;
const ok = (good, name) => {
  process.stdout.write((good ? 'ok   ' : 'FAIL ') + name + '\n');
  if (!good) failed++;
};

const REQUESTS = {
  '/api/config': 'its settings are its own: profile.json and /api/native/profile',
  '/api/inputs/pin': 'pins are in its own settings',
  '/api/theme/set': 'the design is in its own settings, drawn from the same theme files',
  '/api/theme/wallpaper/': 'read from the themes folder',
  '/api/frontend-ok': 'only for the page the manager updates',
  '/api/lg-home': 'only for the old takeover of LG’s Home, LG’s Home opens as an app',
  '/api/log': 'timing marks of the page',
  '/api/live/home': 'the favourite channels over Classic’s dock, which the native Home does not have; they are in Live TV itself',
};
const TEXTS = {
  'Delete letter': 'read aloud by a browser only, the key shows a drawing',
  'Switch to LG Home?': 'the old takeover: LG’s Home opens as an app',
  'Switch now': 'the old takeover',
  'about a minute': 'the old takeover',
  'Switching to LG Home... Come back with the Calm TV app or a restart.': 'the old takeover',
  'Could not switch': 'the old takeover',
};

// Live TV is an app of its own (live/), made from Classic's live.js and checked by tests/live.mjs
const pages = list('app/src/js/', '.js').filter(f => f !== 'live.js');
const classic = pages.map(f => read('app/src/js/' + f)).join('\n');
const sources = list('native/src/', '.rs').filter(f => f !== 'simulator.rs');
const native = sources.map(f => read('native/src/' + f).split('#[cfg(test)]')[0]).join('\n');

const paths = text => [...new Set((text.match(/['"]\/(?:api|icon)\/[\w/-]*/g) || []).map(p => p.slice(1)))].sort();
const theirs = paths(classic),
  mine = paths(native);
ok(theirs.length > 20 && mine.length > 20, `${theirs.length} requests of Classic, ${mine.length} of the native Home`);
for (const p of theirs) {
  const known = mine.includes(p);
  if (REQUESTS[p]) ok(true, `${p}: ${known ? 'also named here, ' : ''}${REQUESTS[p]}`);
  else ok(known, `${p} is asked by both`);
}
for (const p of Object.keys(REQUESTS)) ok(theirs.includes(p), `the reason for ${p} is still needed`);

const texts = new Set();
for (const m of classic.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) texts.add(eval(m[1] + m[2] + m[1]));
const missing = [...texts].filter(t => !native.includes(t) && !native.includes(JSON.stringify(t).slice(1, -1)));
ok(texts.size > 150, `${texts.size} texts of Classic`);
ok(!missing.some(t => !TEXTS[t]), 'no text of Classic is missing: ' + JSON.stringify(missing.filter(t => !TEXTS[t])));
ok(
  Object.keys(TEXTS).every(t => missing.includes(t)),
  'every reason for a missing text is still needed'
);

// Who answers the native Home. The parts are made without being started.
const home = require('../../helper/config.js').memory({});
const luna = async () => ({ returnValue: true });
const ctx = {
  config: home,
  luna,
  noStartup: true,
  profile: { get: () => ({}) },
  inputhook: { status: () => ({}), ensure() {} },
  feature: () => null,
  log() {},
};
const quiet = [console.log, console.error];
console.log = console.error = () => {};
const parts = [
  'apps',
  'native',
  'running',
  'house',
  'quick',
  'inputkey',
  'presses',
  'system',
  'vpn',
  'phone',
  'weather',
  'theme',
  'widgets',
  'actions',
].map(n => require(`../../helper/${n}.js`).create(ctx));
[console.log, console.error] = quiet;
for (const p of mine) {
  const f = parts.find(
    f => (f.paths || []).some(q => q === p || (p.endsWith('/') && q.startsWith(p))) || (f.prefix && p.startsWith(f.prefix))
  );
  ok(!!f || !!REQUESTS[p], `${p} is answered by ${f ? f.name : 'nobody: ' + (REQUESTS[p] || 'unknown')}`);
}
// the dashboard: the same widgets and cities on both sides
const widgets = require('../../helper/widgets.js');
const same = (a, b, name) => ok(JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()), name + ': ' + a.length);
const rust = file => read('native/src/' + file);
const kinds = rust('dashboard.rs')
  .match(/fn id\(self\)[^]*?\n    }/)[0]
  .match(/"\w+"/g)
  .map(eval);
same(
  kinds,
  widgets.KINDS.map(k => k[0]),
  'widgets known to Home and the service'
);
ok(
  widgets.KINDS.every(k => rust('dashboard.rs').includes(`"${k[1]}"`)),
  'with the same names'
);
const zones = [...rust('zones.rs').matchAll(/zone\(\s*"(\w+)",\s*"([^"]+)"/g)].map(m => m[1] + m[2]);
same(
  zones,
  widgets.ZONES.map(z => z.join('')),
  'cities of the world clocks'
);
process.exit(failed ? 1 : 0);
