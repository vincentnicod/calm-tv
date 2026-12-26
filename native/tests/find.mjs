// Classic's own search functions on synthetic apps and inputs, for one language. Nothing is opened or stored.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const js = name => read('../../app/src/js/' + name + '.js');
const calm = js('calm'),
  find = js('find');
const context = vm.createContext({ inputs: null, t: v => v, lastPort: () => 0, query: '', catalogue: [], matches: [] });
for (const block of [
  js('core'),
  js('config'),
  calm.slice(calm.indexOf('var GLYPHS ='), calm.indexOf('var GLYPH_MENU')),
  calm.slice(calm.indexOf('var IPTV_RE'), calm.indexOf('function setLook(')),
  calm.slice(calm.indexOf('function hdmiDevs('), calm.indexOf('function lastPort()')),
  calm.slice(calm.indexOf('function hdmiPin()'), calm.indexOf('var HDMI_NAMES')),
  find.slice(find.indexOf('function fold('), find.indexOf('function node(')),
])
  vm.runInContext(block, context);
const locale = process.argv[2];
// localeCompare without a language uses the browser's: say which one it is here
vm.runInContext(
  `String.prototype.localeCompare = (c => function (b) { return c.compare(this, b); })(new Intl.Collator('${locale}'));`,
  context
);
const apps = [
  ['youtube.leanback.v4', 'YouTube AdFree'],
  ['ch.tele', 'Télé-Zürich'],
  ['ch.oeil', 'Œil de bœuf'],
  ['de.strasse', 'Straße & Söhne'],
  ['es.nandu', 'Ñandú'],
  ['es.nunez', 'Nuñez'],
  ['es.nz', 'Nz'],
  ['fr.ete', 'Été'],
  ['fr.eau', 'Eau'],
  ['se.ake', 'Åke'],
  ['x.zebra', 'zebra'],
  ['x.Apfel', 'Apfel'],
  ['x.apfel2', 'äpfel'],
  ['com.webos.app.browser', 'Browser'],
  ['com.webos.app.hdmi2', 'Console', { input: 2 }],
  ['com.webos.app.hdmi4', 'HDMI 4', { input: 4 }],
  ['org.webosbrew.hbchannel', 'Homebrew Channel'],
  ['my.settings.tool', 'Tool'],
  ['x.hidden', 'Hidden'],
  ['x.off', 'Off input', { input: 1, off: true }],
  ['x.system', 'System thing', { systemApp: true }],
  ['x.invisible', 'Invisible', { visible: false }],
  ['example.iptv', 'My IPTV Player'],
  ['bad id', 'Bad'],
  ['x.renamed', 'Original name'],
  ['x.ligne', 'Ligne\u00a0fine\u2009— 1ère'],
].map(([id, title, more]) => ({ id, title, ...more }));
const inputs = [
  { appId: 'com.webos.app.hdmi1', port: 1, label: ' Décodeur ', hdmiPlugIn: true },
  { appId: 'com.webos.app.hdmi2', port: 2, label: 'hdmi2', hdmiPlugIn: true },
  { appId: 'com.webos.app.hdmi3', port: 3, label: 'PS4', hdmiPlugIn: false },
  { appId: 'com.webos.app.hdmi4', port: 4, label: 'Apple TV', hdmiPlugIn: true, hdmiSignalExist: false },
];
const config = { hidden: ['x.hidden'], tiles: { 'x.renamed': { label: 'Mon Émission' }, 'com.webos.app.hdmi1': { label: 'Box' } } };
const usage = { 'x.zebra': 4, 'fr.ete': 2.5 };
for (const devices of [inputs, []]) {
  Object.assign(context, { apps, usage, cfg: config, inputs: devices });
  context.catalogue = context.entries();
  for (const query of [
    '',
    'e',
    'ETE',
    'oeil',
    'strasse',
    'zurich',
    'nun',
    'ñ',
    'hdmi',
    'hdmi 1',
    'console',
    'original',
    'emis',
    'tube',
    'iptv',
    'my',
    '1',
    'l i g',
    'x',
    '!!',
    'zzz',
  ]) {
    context.query = query;
    context.filter();
    console.log(
      JSON.stringify({
        query,
        folded: context.fold(query),
        inputs: devices,
        snapshot: { apps, config, usage },
        ids: context.matches.map(m => [m.id, m.label, m.input ?? null]),
      })
    );
  }
}
