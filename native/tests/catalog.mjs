// Compare with the functions from Classic, without an active browser or TV bridge.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { OWN_TILE } from './tile.mjs';
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const js = name => read('../../app/src/js/' + name + '.js');
const calm = js('calm');
const context = vm.createContext({ inputs: null, t: v => v });
for (const block of [
  js('core'),
  js('config'),
  calm.slice(calm.indexOf('var GLYPHS ='), calm.indexOf('var GLYPH_MENU')),
  calm.slice(calm.indexOf('var IPTV_RE'), calm.indexOf('function setLook(')),
  calm.slice(calm.indexOf('function hdmiLabel()'), calm.indexOf('var HDMI_NAMES')),
])
  vm.runInContext(block, context);
vm.runInContext(OWN_TILE, context);
const sample = JSON.parse(read('../fixtures/home.json'));
const variants = [
  sample.apps,
  sample.apps.filter(a => !['example.box', 'example.cable'].includes(a.id)),
  [...sample.apps, { id: 'player2', title: 'Orange TV IPTV' }, { id: 'tv2', title: 'Zattoo' }, { id: 'music', title: 'Écouter' }],
  [
    { id: 'x', title: 'STB Emu' },
    { id: 'y', title: 'Telenet TV' },
    { id: 'z', title: 'Öffnen' },
    { id: 'b', title: 'SpotifyX' },
    { id: 'a', title: 'Spotify - Music' },
    { id: 'in', title: 'A IPTV', input: 3, off: true },
  ],
  [
    { id: 'x', title: 'OTT Navigator' },
    { id: 'y', title: 'Virgin TV Go' },
    { id: 'z', title: 'iboPlayer' },
    { id: 's', title: 'Été' },
    { id: 'q', title: 'Eau' },
  ],
];
for (const apps of variants)
  for (const sort of ['alpha', 'usage'])
    for (const liveTv of [true, false])
      for (const saved of [true, false]) {
        const config = {
          ...sample.config,
          sort,
          options: { liveTv },
          dock: saved ? sample.config.dock : [],
          tiles: { ...sample.config.tiles, x: { label: 'Films', icon: 'film' }, s: { label: 'Écran', icon: 'invalid' } },
        };
        const input = { ...sample, apps, config };
        const items = [...apps, { id: '__hdmi', title: 'HDMI' }];
        if (liveTv) items.push({ id: '__live', title: 'Live TV' });
        Object.assign(context, { apps: items, usage: input.usage, cfg: config, TH: config.theme });
        const ids = context.dockIds();
        const card = a => ({ id: a.id, ...context.look(a), input: a.input ?? null, off: !!a.off });
        const dock = ids.map(id => card(items.find(a => a.id === id)));
        const grid = items
          .filter(a => !context.isHidden(a.id) && !ids.includes(a.id))
          .sort(context.byOrder)
          .map(card);
        console.log(JSON.stringify({ input, expected: { dock, grid } }));
      }
