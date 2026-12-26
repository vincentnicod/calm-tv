// Run the actual web launcher functions against synthetic inputs. No TV or helper.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = name => readFileSync(new URL('../../app/src/js/' + name + '.js', import.meta.url), 'utf8');
const classic = vm.createContext({});
for (const file of ['core', 'config']) vm.runInContext(src(file), classic);
const automatic = src('calm').match(/function defaultDock\(\) \{[\s\S]*?\n\}/);
if (!automatic) throw Error('Classic defaultDock moved. Update the comparison harness.');
vm.runInContext(automatic[0], classic);
const youtube = 'youtube.leanback.v4';
const full = ['__hdmi', 'example.tv', youtube, 'example.player', 'netflix', 'amazon', 'com.disney.disneyplus-prod'];
for (const ids of [full, ['__hdmi', 'amazon'], [youtube, 'netflix'], []]) {
  for (const saved of [undefined, [], ['missing', 'amazon', '__hdmi', youtube], ['missing']]) {
    for (const hidden of [[], ['amazon', 'example.tv']]) {
      for (const limit of [1, 4, 5, 8]) {
        const tv = ids.find(i => i === 'example.tv') || '';
        const iptv = ids.find(i => i === 'example.player') || '';
        Object.assign(classic, {
          apps: ids.map(id => ({ id })),
          TH: { dockN: limit },
          cfg: { dock: saved, hidden },
          tvAppId: () => tv,
          iptvId: () => iptv,
        });
        console.log(['dock', ids, saved, hidden, limit, tv, iptv, classic.dockIds()].join('\t'));
      }
    }
  }
}
for (const topbar of [undefined, [], [{ action: 'live' }, { app: 'switch' }, { action: 'switch' }, { action: 'find' }]]) {
  for (const liveTv of [true, false]) {
    for (const available of [true, false]) {
      classic.cfg = { topbar, options: { liveTv } };
      classic.switchAvailable = available;
      const name = b => b.action || '@' + b.app;
      console.log(['bar', liveTv, available, topbar === undefined ? 'default' : topbar.map(name), classic.shownBar().map(name)].join('\t'));
    }
  }
}

// The same walk with the arrows over every size of grid the designs have
const walk = vm.createContext({ snapMove() {}, setFocus: (r, c) => Object.assign(walk, { r, c }) });
const part = (file, name) => {
  const code = src(file).match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
  if (!code) throw Error('Classic ' + name + ' moved. Update the comparison harness.');
  vm.runInContext(code[0], walk);
};
part('controls', 'moveHome');
part('theme', 'mapCol');
let seed = 7;
const next = n => (seed = (seed * 48271) % 2147483647) % n;
for (const columns of [4, 5, 6, 8, 9, 10, 12]) {
  for (const [bar, dock, apps] of [
    [6, 5, 31],
    [7, 4, columns * 3],
    [5, 8, columns + 1],
    [6, 1, 1],
    [1, 3, 0],
  ]) {
    const widths = [bar, dock];
    for (let n = apps; n > 0; n -= columns) widths.push(Math.min(n, columns));
    Object.assign(walk, { rows: widths.map(n => Array(n)), r: 1, c: 0 });
    let keys = '',
      places = [];
    for (let i = 0; i < 300; i++) {
      // Longer runs in one direction, so the ends are reached
      const k = next(3) || !keys ? next(4) : +keys[keys.length - 1];
      keys += k;
      walk.moveHome(37 + k);
      places.push(walk.r + '.' + walk.c);
    }
    console.log(['move', widths, keys, places].join('\t'));
  }
}
