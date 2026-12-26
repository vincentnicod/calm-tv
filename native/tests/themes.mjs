// Classic's own theme schema on every shipped theme and on deterministic hostile input. No network, TV or service.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const schema = createRequire(import.meta.url)(path.join(root, 'helper/themeschema.js'));
const emit = (id, raw, base, baseId) => {
  const t = schema.normalize(raw, id, base?.v, '/nonexistent');
  const r = t && schema.resolve(t);
  const css = r?.vars;
  const px = v => parseFloat(v);
  console.log(
    JSON.stringify({
      id,
      raw,
      baseId: baseId || null,
      theme: t,
      resolved: r && {
        viewTop: px(css['--view-top']),
        gridTop: px(css['--grid-t']),
        push: r.push,
        overlay: r.overlay,
        accentInk: css['--acc-ink'],
        focus: css['--focus'],
        dockN: r.dockN,
        cols: r.cols,
      },
    })
  );
  return t;
};
const dir = path.join(root, 'themes');
const shipped = readdirSync(dir).filter(id => existsSync(path.join(dir, id, 'theme.json')));
const all = shipped.map(id => emit(id, JSON.parse(readFileSync(path.join(dir, id, 'theme.json'), 'utf8'))));

// A small generator with a fixed seed: the same cases on every run.
let seed = 20261222;
const next = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const pick = a => a[next(a.length)];
const odd = [
  null,
  '',
  '#ABCDEF',
  '#abc',
  'red',
  -5,
  0,
  0.5,
  2.5,
  99999,
  true,
  false,
  [],
  {},
  'left',
  'center',
  'bottom',
  'push',
  'overlay',
  '../a.jpg',
];
for (let i = 0; i < 400; i++) {
  const raw = { name: pick(['Test', '', null, 'é'.repeat(80)]), author: pick(['A', undefined]), unknown: { deep: 1 } };
  for (const [key, type, spec] of schema.SCHEMA) {
    if (next(3)) continue;
    const [group, name] = key.split('.');
    raw[group] = raw[group] || {};
    raw[group][name] =
      next(3) === 0
        ? pick(odd)
        : type === 'enum'
          ? pick(spec)
          : type === 'bool'
            ? !!next(2)
            : /^color/.test(type)
              ? '#' + ('00000' + next(16777216).toString(16)).slice(-6)
              : type === 'file'
                ? 'missing.jpg'
                : spec[0] + ((spec[1] - spec[0]) * next(1000)) / 1000;
  }
  const n = next(all.length + 1);
  emit('case-' + i, raw, all[n], all[n]?.id);
}
for (const [id, raw] of [
  ['Bad Id', {}],
  ['ok', null],
  ['ok', 'text'],
  ['', {}],
  ['a'.repeat(31), {}],
  ['ok', { dock: null, colors: 3 }],
])
  emit(id, raw);
