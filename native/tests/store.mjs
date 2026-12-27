// Classic's theme module against folders of good, broken and hostile themes. Built-in choices only, so nothing is downloaded.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = process.argv[2];
rmSync(dir, { recursive: true, force: true });
const put = (id, raw) => {
  mkdirSync(path.join(dir, id), { recursive: true });
  writeFileSync(path.join(dir, id, 'theme.json'), typeof raw === 'string' ? raw : JSON.stringify(raw));
};
put('plain', { name: 'Plain', dock: { count: 6 } });
put('child', { extends: 'plain', colors: { accent: '#AA3311' } });
put('grandchild', { extends: 'child', dock: { w: 300 } });
put('from-builtin', { extends: 'lin', clock: { x: 200 } });
put('orphan', { extends: 'nowhere' });
put('loop-a', { extends: 'loop-b' });
put('loop-b', { extends: 'loop-a' });
put('self', { extends: 'self' });
put('broken', '{"name":');
put('text', '"hello"');
put('list', '[]');
put('Upper', { name: 'no' });
put('lin', { name: 'Not the real Lin', dock: { count: 8 } });
put('empty', '');
mkdirSync(path.join(dir, 'folder', 'theme.json'), { recursive: true });
put('walled', { effects: { wallpaper: 'warm.jpg' } });
copyFileSync(path.join(root, 'themes/warm/warm.jpg'), path.join(dir, 'walled', 'warm.jpg'));
put('fake-wall', { effects: { wallpaper: 'wall.png' } });
writeFileSync(path.join(dir, 'fake-wall', 'wall.png'), 'not an image at all');
put('escape', { effects: { wallpaper: '../walled/warm.jpg' } });
process.env.CALMTV_THEMES = dir;
const require = createRequire(import.meta.url);
const theme = require(path.join(root, 'helper/theme.js'));
const memory = require(path.join(root, 'helper/config.js')).memory;
const make = start => {
  const config = memory({ theme: start });
  return { config, api: theme.create({ config, noStartup: true }) };
};
for (const id of 'classic lin plain child grandchild from-builtin orphan loop-a loop-b self broken text list Upper empty folder walled fake-wall escape missing'.split(
  ' '
)) {
  const r = make({ id }).api.resolved();
  console.log(
    JSON.stringify({
      kind: 'show',
      id,
      shown: r.id,
      accent: r.vars['--acc'],
      dockN: r.dockN,
      wallpaper: r.wallpaper ? r.wallpaper.file : '',
      name: r.name,
    })
  );
}
const call = async (m, act, body) => {
  let status = 0;
  const res = { writeHead: c => (status = c), end: () => {} };
  await m.api.handle({ method: 'POST' }, res, '/api/theme/' + act, async () => body);
  return status;
};
for (const start of [
  undefined,
  {},
  { id: 'lin' },
  { id: 'lin', accent: '#4C8DFF' },
  { id: 'missing' },
  { id: 'verre', prev: { id: 'calm', accent: '#ff5a5f' } },
  { id: 'verre', prev: { id: 'gone' } },
])
  for (const [act, body] of [
    ['set', { id: 'aurore', quick: true }],
    ['set', { id: 'lin', quick: true }],
    ['set', { id: 'classic', quick: true }],
    ['set', { id: 'verre', accent: '#2EC4B6', quick: true }],
    ['set', { id: 'verre', accent: 'red', quick: true }],
    ['set', { id: 'verre', accent: '', quick: true }],
  ]) {
    const m = make(start && JSON.parse(JSON.stringify(start)));
    const status = await call(m, act, body);
    console.log(JSON.stringify({ kind: 'set', start: start ?? null, body, ok: status === 200, theme: m.config.get().theme ?? null }));
  }
