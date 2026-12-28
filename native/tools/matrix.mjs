// Every design, language and overlay of the desktop preview: the same picture twice, every text there and readable, a moving dim idle
// screen, and views without apps, inputs or a service. Pictures and one sheet for each part stay in target/matrix. Run in native/ after
// a build, the debug one unless another is named:
//   node tools/matrix.mjs [target/release/calm-home] [--accept CODE]
// A change of what was accepted last fails, and gives the CODE that accepts exactly this change after a look at the pictures.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PRIVATE,
  causes,
  controls,
  count,
  drift,
  judge,
  lowest,
  missing,
  read,
  review,
  covering,
  touching,
  withheld,
  write,
} from './contrast.mjs';
import { program } from './program.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const given = process.argv.slice(2);
const at = given.indexOf('--accept');
const accept = at < 0 ? '' : given.splice(at, 2)[1] || 'nothing';
const app = given[0] || 'target/debug/calm-home';
console.log(program(app, 'matrix.mjs'));
const out = 'target/matrix';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const THEMES = JSON.parse(fs.readFileSync('../themes/index.json')).themes.map(t => t.id);
const LANGUAGES = ['en-GB', 'en-US', 'fr-FR', 'de-DE', 'nl-NL', 'es-ES'];
// Keys from the dock. The last button of the bar is Customise, the first ones depend on the design's order.
const RIGHT = 'Right,Right,Right,Right,Right,Right,Right,Right';
// The buttons of the remote with one that is taught, up to the card that tries them
const TAUGHT = `Up,${RIGHT},ok,Down,ok,ok,Down,Down,ok,${'wait,'.repeat(16)}Down,Down`;
// The last row but one of Customise. CHANGED: after a setting that the service does not have yet
const STATUS = `Up,${RIGHT},ok,${'Down,'.repeat(20)}Up,ok`;
const CHANGED = STATUS.replace('ok,', 'ok,Down,Down,Down,Down,Down,ok,');
const COPIES = ',Down,Down,Down,Down,Down,Down,ok';
// Customise, Top buttons, Add a button: At home, once something was chosen for it
const HOUSE = `Up,${RIGHT},ok,${'Down,'.repeat(11)}ok,${'Down,'.repeat(5)}ok${',Down'.repeat(7)}`;
const VIEWS = {
  home: [],
  dock: ['--play', 'Right,Right'],
  grid: ['--play', 'Right,Down,wait,wait'],
  bar: ['--play', 'Up'],
  app: ['--play', 'Right,hold,Down'],
  customise: ['--play', `Up,${RIGHT},ok`],
  row: ['--play', `Up,${RIGHT},ok,Down,ok`],
  lesson: ['--play', `Up,${RIGHT},ok,Down,ok,ok,Down,Down,ok`],
  taught: ['--play', `Up,${RIGHT},ok,Down,ok,ok,Down,Down,ok,wait,wait`],
  tried: ['--presses', '--play', `${TAUGHT},ok,wait,wait,wait,wait,wait`],
  styles: ['--play', `Up,${RIGHT},ok,Up,ok`],
  system: ['--play', '0,0,0,wait'],
  status: ['--play', STATUS],
  lost: ['--leaves', '--play', CHANGED + ',minute'], // the service has gone since
  copies: ['--play', STATUS + COPIES],
  compare: ['--play', CHANGED + COPIES + ',Down,ok,Down'],
  back: ['--play', CHANGED + COPIES + `,Down,ok,${'Down,'.repeat(9)}ok,wait,Down,ok`], // the question before going back to a copy
  find: ['--play', 'Up,Right,ok,N,E'],
  dashboard: ['--dashboard'],
  actions: ['--actions', '--play', 'ok'],
  weather: ['--sample-weather', '61'],
  house: ['--house', '--play', HOUSE],
  'house-button': ['--house', '--play', HOUSE + ',ok'],
  'action-list': ['--named', '--play', HOUSE + ',Down'],
  'action-button': ['--named', '--play', HOUSE + ',ok'],
  offline: ['--offline'], // the very first start, without a service
  help: ['--offline', '--play', 'minute,minute'], // and still without one two minutes later
  masked: ['--watched'], // a paired device looks: the dashboard without its private details
  masks: ['--masks', '--play', 'Down,Down'], // the setting for it
  idle: ['--idle', '240'],
  later: ['--idle', '300'],
};
const EMPTY = {
  'find-nothing': ['--play', 'Up,Right,ok,X,Q,X'],
  'inputs': ['--fixture', 'hdmi'],
  'names': ['--fixture', 'long', '--play', 'Right,Down,wait'],
  'scripts': ['--fixture', 'scripts', '--play', 'Down,wait'],
  'no-dock': ['--fixture', 'bare'],
  'no-dock-customise': ['--fixture', 'bare', '--play', `Up,${RIGHT},ok`],
  'no-dock-status': ['--offline', '--fixture', 'bare', '--play', `Up,${RIGHT},ok,Down,Down,Down,ok`],
  'no-dock-help': ['--fixture', 'bare', '--play', 'minute,minute'],
  'no-dock-help-idle': ['--fixture', 'bare', '--play', 'minute,minute', '--idle', '240'],
};
// The three choices of "Easier to see" together, judged by the stricter limits. The list itself, then with a choice being tried in it.
const EASIER = 'contrast=strong,focus=clear,text=large';
const LIST = `Up,${RIGHT},ok,Down,Down,Down,Down,Down,Down,Down,Down,ok`;
// A dashboard with rows in its widgets: the forecast and the world clocks.
const BOARD = ['--dashboard', '--play', 'Down,Down,ok,Down,Down,Down,ok,Down,ok,back'];
const TRIED = { 'contrast': 'Down,wait', 'focus': 'Down,Down,Down,wait', 'text': 'Down,Down,Down,Down,Down,wait' };
// Lists with a long title or long rows, and the questions, in every language: `row` counts down from the top of Customise.
const row = (n, then = '') => `Up,${RIGHT},ok,${'Down,'.repeat(n)}ok${then}`;
const down = n => 'Down,'.repeat(n);
const LISTS = {
  'homes': ['--play', row(2)],
  'vpn': ['--play', row(4)],
  'cities': ['--play', row(7)],
  'top': ['--play', row(11)],
  'top-add': ['--play', row(11, `,${down(5)}ok`)],
  'power': ['--play', row(11, `,${down(5)}ok,${down(5)}ok,wait,wait,${RIGHT},Right,Left,ok`)],
  'hidden': ['--play', row(12)],
  'reset': ['--play', `Up,${RIGHT},ok,${down(20)}ok`],
  'app-name': ['--fixture', 'long', '--play', 'Right,hold'],
  'compare': VIEWS.compare,
  'try': ['--presses', '--play', TAUGHT],
  'board': BOARD,
  // A clock in another zone at two in the morning, where it is still the day before
  'zones': [
    '--hour',
    '2',
    '--dashboard',
    '--play',
    `Down,Down,ok,Down,Down,Down,ok,Down,ok,back,ok,ok,${[3, 2, 3, 7, 2].map(n => down(n) + 'ok').join()},back`,
  ],
};
const jobs = [];
const add = (name, args) => {
  if (withheld(args).length) throw Error(`${name} would show ${withheld(args).map(o => PRIVATE[o])}`);
  jobs.push({
    name,
    design: args[args.indexOf('--theme') + 1] + (args.includes('--easier') ? ', easier' : ''),
    strict: args.includes('--easier'),
    dim: /-(idle|later)$/.test(name),
    args: ['--themes', '../themes', ...args, '--shot', `${out}/${name}.png`],
  });
};
for (const theme of THEMES) for (const [v, a] of Object.entries(VIEWS)) add(`${theme}-${v}`, ['--theme', theme, ...a]);
for (const locale of LANGUAGES)
  for (const theme of ['classic', 'lin'])
    for (const [v, a] of Object.entries(VIEWS))
      if (theme !== 'lin' || !/idle|later|dock/.test(v)) add(`${locale}-${theme}-${v}`, ['--theme', theme, '--locale', locale, ...a]);
for (const theme of ['classic', 'verre', 'lin', 'calm', 'large', 'compact'])
  for (const [v, a] of Object.entries(EMPTY)) add(`${theme}-${v}`, ['--theme', theme, ...a]);
// That somebody looks, on Home. With the button of the dashboard some designs show only the icons of the buttons
for (const theme of THEMES) add(`watched-${theme}`, ['--theme', theme, '--locale', 'en-GB', '--watched', '--play', 'back']);
for (const theme of THEMES)
  for (const locale of LANGUAGES.filter(l => !/^en/.test(l)))
    for (const [v, keys] of [
      ['seven', 'back'],
      ['seven-on', 'back,Up,Right'],
    ])
      add(`${v}-${theme}-${locale}`, ['--theme', theme, '--locale', locale, '--dashboard', '--play', keys]);
for (const theme of THEMES) add(`${theme}-board`, ['--theme', theme, ...BOARD]);
// The rest of the test of the buttons, in every language
const TRY = { card: '', begun: ',ok', ready: ',ok,wait,wait', places: ',ok,Down,ok', presses: ',ok,Down,Down,ok' };
for (const locale of LANGUAGES)
  for (const [v, keys] of Object.entries(TRY))
    add(`try-${locale}-${v}`, ['--theme', 'classic', '--locale', locale, '--presses', '--play', TAUGHT + keys]);
// The time, the date and the large name in every language, with long names, accents on capitals and letters of another font
const NAMES = { name: 'Right', long: 'Down,Left,wait', other: 'Down,Right,Right,Right,Right,Right,wait' };
for (const theme of THEMES)
  for (const locale of LANGUAGES)
    for (const [v, keys] of Object.entries(NAMES))
      add(`fit-${theme}-${locale}-${v}`, ['--theme', theme, '--locale', locale, '--fixture', 'long', '--play', keys]);
for (const theme of THEMES) {
  const own = ['--theme', theme, '--easier', EASIER];
  for (const [v, a] of Object.entries(VIEWS)) if (!/offline|later/.test(v)) add(`easier-${theme}-${v}`, [...own, ...a]);
  for (const [v, a] of Object.entries(EMPTY)) if (/nothing|inputs|names/.test(v)) add(`easier-${theme}-${v}`, [...own, ...a]);
  const long = Object.entries(NAMES).map(([v, keys]) => ['fit-' + v, ['--fixture', 'long', '--play', keys]]);
  for (const [v, a] of [['list', ['--play', LIST]], ['board', BOARD], ...long]) add(`easier-${theme}-${v}`, [...own, ...a]);
  add(`${theme}-list`, ['--theme', theme, '--play', LIST]);
  // The landscapes are brightest by day.
  if (/^(classic|verre)$/.test(theme))
    for (const [v, hour] of Object.entries({ dawn: '8', day: '12' }))
      for (const [w, keys] of Object.entries({ home: 'Right,wait', bar: 'Up', grid: 'Down', styles: `Up,${RIGHT},ok,ok` }))
        add(`easier-${theme}-${v}-${w}`, [...own, '--hour', hour, '--play', keys]);
  for (const [v, keys] of Object.entries(TRIED)) add(`${theme}-list-${v}`, ['--theme', theme, '--play', `${LIST},${keys}`]);
}
for (const locale of LANGUAGES)
  for (const theme of ['classic', 'lin'])
    for (const [v, a] of Object.entries({ ...VIEWS, list: ['--play', LIST] }))
      if (!/offline|idle|later|weather/.test(v))
        add(`easier-${locale}-${theme}-${v}`, ['--theme', theme, '--locale', locale, '--easier', EASIER, ...a]);
for (const locale of LANGUAGES)
  for (const theme of ['classic', 'large'])
    for (const [v, a] of Object.entries(LISTS)) {
      const own = ['--theme', theme, '--locale', locale];
      add(`list-${locale}-${theme}-${v}`, [...own, ...a]);
      add(`easier-list-${locale}-${theme}-${v}`, [...own, '--easier', EASIER, ...a]);
    }
// What a view shows, without its choices and its file; French is what the preview speaks unless told otherwise.
const view = j => {
  const a = j.args.slice(0, -2).filter((x, i, all) => x !== '--easier' && all[i - 1] !== '--easier');
  return [...a, ...(a.includes('--locale') ? [] : ['--locale', 'fr-FR'])].sort().join(' ');
};
// The usual view beside each one with larger text. What no list above has is drawn only to compare the words, and not judged.
const usual = new Map(jobs.filter(j => !j.strict).map(j => [view(j), j]));
const beside = [];
for (const j of jobs.filter(j => j.strict && !usual.has(view(j)))) {
  const args = j.args.filter((a, i) => a !== '--easier' && j.args[i - 1] !== '--easier');
  beside.push({ name: 'usual-' + j.name, args: args.map(a => a.replace(j.name, 'usual-' + j.name)) });
  usual.set(view(j), beside.at(-1));
}
// Once more in another order, where the textures kept from other views are different ones
const again = jobs
  .filter((_, i) => i % 5 === 0)
  .map(j => ({ name: j.name, again: true, args: j.args.map(a => a.replace('.png', '~.png')) }));
// Home of Paysage without its dock, twice: judged as if it were classic-home it must fail, although it has texts and is always the same
const broken = ['lost', 'lost~'].map(name => ({
  name,
  args: ['--themes', '../themes', '--theme', 'classic', '--fixture', 'bare', '--shot', `${out}/${name}.png`],
}));
const all = [...jobs, ...beside, ...again.reverse(), ...broken];

// A few processes side by side, each with its share of the list
const share = Math.min(4, Math.max(1, os.cpus().length >> 2));
await Promise.all(
  Array.from({ length: share }, (_, n) => {
    const own = all.filter((_, i) => Math.floor((i * share) / all.length) === n);
    const list = `${out}/tour-${n}.txt`;
    fs.writeFileSync(list, own.map(j => JSON.stringify(j.args)).join('\n'));
    return new Promise((done, fail) => {
      const p = spawn(app, ['--tour', list], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, TZ: 'Europe/Paris' } });
      let text = '';
      p.stdout.on('data', d => (text += d));
      p.on('close', code => {
        const lines = text.trim().split('\n').filter(Boolean);
        lines.forEach((l, i) => Object.assign(own[i], JSON.parse(l)));
        code || lines.length !== own.length ? fail(Error(`part ${n} ended at ${own[lines.length]?.name}`)) : done();
      });
    });
  })
);

let failed = 0;
const bad = text => (failed++, console.log('FAIL ' + text));
const hash = name =>
  createHash('sha256')
    .update(fs.readFileSync(`${out}/${name}.png`))
    .digest('hex');
for (const j of again) if (hash(j.name) !== hash(j.name + '~')) bad(`${j.name} is another picture the second time`);
for (const j of jobs) {
  if (!j.texts.length) bad(`${j.name} has no text`);
  touching(j).forEach(bad);
  covering(j).forEach(bad);
  const help = j.texts.filter(t => t.part === 'help');
  if (help.length !== (/-help$/.test(j.name) ? 3 : 0)) bad(`${j.name} says ${help.length} lines of help`);
  for (const { text, box } of help) // inside the safe area (render.rs)
    if (box[0] < 64 || box[0] + box[2] > 1856) bad(`${j.name}: “${text}” does not fit`);
  // LIMIT in src/render.rs
  if (j.cache > 24 * 1024 * 1024) bad(`${j.name} keeps too many textures`);
  if (j.dim) {
    if (j.texts.length > 2) bad(`${j.name} shows more than the time and the date: ${j.texts.map(t => t.text)}`);
  }
}
// Only the name of an app may end in “…”, under its tile and as the large name. No title, row or sentence does.
for (const j of jobs)
  for (const t of j.texts) if (t.short && !/^(dock|grid|title)/.test(t.part)) bad(`${j.name} cuts “${t.text}” (${t.part})`);
// The larger text says all that the usual one says: no line is lost, and nothing ends in “…” that did not before.
const words = j =>
  j.texts
    .flatMap(t => t.text.split(/\s+/))
    .sort()
    .join(' ');
const short = j => j.texts.filter(t => t.short).flatMap(t => t.text.split(/\s+/));
for (const j of jobs.filter(j => j.strict)) {
  const other = usual.get(view(j));
  if (words(j) !== words(other)) bad(`${j.name} says “${words(j)}” instead of “${words(other)}”`);
  const left = short(other);
  const lost = short(j).filter(w => !left.includes(w));
  if (lost.length) bad(`${j.name} shortens “${lost.join(' ')}”`);
}
for (const t of THEMES) if (hash(`${t}-idle`) === hash(`${t}-later`)) bad(`${t}: the idle clock does not move`);
for (const t of THEMES) if (hash(`${t}-home`) === hash(`${t}-idle`)) bad(`${t}: no idle screen`);
// The rules for the texts are in contrast.mjs, what was accepted last in controls.txt and contrast.json. low.json has what is below the
// limit, one entry for each cause, with its worst place: the box on the screen, the ink and what is behind it
const seen = causes(jobs);
const low = [...seen].filter(([, c]) => c.low).sort((a, b) => a[1].ratio - b[1].ratio);
fs.writeFileSync(`${out}/low.json`, JSON.stringify(Object.fromEntries(low), null, 1));
if (!jobs.some(j => j.texts.some(t => Math.abs(t.ratio * 100 - Math.round(t.ratio * 100)) > 1e-6))) bad('the ratios are rounded');
const [file, list] = ['tools/contrast.json', 'tools/controls.txt'];
const kept = JSON.parse(fs.readFileSync(file));
const expected = read(fs.readFileSync(list, 'utf8'));
const shown = controls(jobs);
judge(seen, kept).forEach(bad);
const absent = missing(shown, expected);
const changes = [...absent, ...drift(seen, kept)];
const code = review(changes);
fs.writeFileSync(`${out}/changes.txt`, changes.map(c => c + '\n').join(''));
if (accept && accept === code && changes.length) {
  kept.lowest = lowest(seen, kept);
  fs.writeFileSync(file, JSON.stringify(kept, null, 2) + '\n');
  fs.writeFileSync(list, write(shown));
  console.log(`accepted ${changes.length} changes, see git diff ${list} ${file}`);
} else {
  changes.slice(0, 40).forEach(bad);
  if (changes.length > 40) bad(`and ${changes.length - 40} more`);
  if (accept) bad(changes.length ? `${accept} is not the code of these changes, nothing was written` : 'there is no change to accept');
  if (changes.length) console.log(`all in ${out}/changes.txt. Wanted? Look at the pictures, then --accept ${code}`);
}
// The check itself
const home = new Map([['classic-home', expected.get('classic-home') || []]]);
const lost = missing(controls([{ ...broken[0], name: 'classic-home' }]), home).filter(m => m.includes(' is gone: dock'));
if (!lost.length || !broken[0].texts.length || hash('lost') !== hash('lost~')) bad('a Home without its dock would not be noticed');

const slow = Math.max(...jobs.map(j => j.ms));
console.log(
  `${jobs.length} views in ${THEMES.length} designs and ${LANGUAGES.length} languages, ${again.length} drawn twice, slowest ${slow} ms`
);
const dim = jobs.filter(j => j.dim);
const sum = name => [...seen.values()].reduce((n, c) => n + c[name], 0);
console.log(`texts: ${count(expected)} expected in ${expected.size} views, ${count(shown)} seen, ${absent.length} changes`);
console.log(`not measured: ${count(controls(dim))} texts of ${dim.length} dim idle views`);
console.log(`only compared, not measured: ${beside.length} usual views beside those with larger text`);
console.log(`never drawn here, private: ${Object.values(PRIVATE).join('; ')}`);
console.log(
  `${sum('low')} of ${sum('count')} measured texts below their limit (WCAG AA, AAA with the stronger contrast), from ${low.length} causes`
);
process.exitCode = failed ? 1 : 0;
