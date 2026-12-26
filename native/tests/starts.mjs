// How times are read, checked and summed up: tools/numbers.mjs, and trial.sh by the same rules. Run with node tests/starts.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { judge, middle, pick, print, session, sessions, sides, summary, table } from '../tools/numbers.mjs';

assert.equal(middle([9, 1, 5]), 5);
assert.equal(middle([10, 1, 4, 2]), 3, 'halfway between the two in the middle');
assert.equal(middle([7]), 7);
assert.equal(middle([]), null);
assert.equal(middle([100, 20, 3]), 20, 'as numbers, not as words');
const runs = [
  { result: 'ok', dock: 30 },
  { result: 'no answer', dock: 5 },
  { result: 'ok', dock: null },
  { result: 'ok', dock: 10 },
  { result: 'ok' },
];
assert.deepEqual(summary(runs, 'dock'), { of: 5, good: 2, middle: 20, worst: 30 });
assert.deepEqual(summary(runs.slice(1, 3), 'dock'), { of: 2, good: 0, middle: null, worst: null }, 'no success is no time');
assert.deepEqual(summary([], 'dock'), { of: 0, good: 0, middle: null, worst: null });

const first = (ms, up, memory, cards) => `first ${ms} up ${up} memory ${memory} cards ${cards}\n`;
const FILES = {
  'odd and even': `session 1-1\n${first(400, 21, 60000, 5)}dock 400\nkey 12\nkey 20\nmove 10 16.7 30.1 1\nreturn 25\nsession 1-1\n${first(380, 19, 61000, 0)}dock 700\nsession 1-1\n${first(901, 40, 59000, 5)}`,
  'two sessions': `session 1-1\n${first(100, 1, 1, 1)}session 2-7\n${first(300, 2, 2, 2)}session 2-7\n${first(400, 3, 3, 3)}`,
  'cut off': `session 3-3\n${first(300, 2, 2, 2)}key 14\nkey 1`,
  'cut off and mended': `session 3-3\n${first(300, 2, 2, 2)}key 1x\nfirst 41x\nsession 3-3\n${first(310, 2, 2, 2)}key 9\n`,
  'no picture': 'session 4-4\nsession 4-4\n',
  'full': `session 5-5\n${first(300, 2, 2, 2)}key 7\nfull\n`,
  'invalid numbers': `session 6-6\n${first(300, 2, 2, 2)}${first(-1, 2, 2, 2)}first 200 up 2 memory 2 cards x\nkey 1e3\nkey 1234567890\nkey  5\nkey 7 \nkey\ndock 3.5\nreturn NaN\nfull stop\nmove 3 1.2.3 9.0 0\nmove 3 1 . 0\nother 5\nkey 8\nmove 4 16.6 9.5 0\nmove 4 16.6 21.0 1\n`,
  // the number of the second session was cut off: what follows is not of the first one
  'a broken number of a session': `session 7-7\n${first(300, 2, 2, 2)}key 14\nsession 8-x\n${first(90, 2, 2, 2)}key 1\nsession\nkey 2\nsession 7-7\n${first(500, 2, 2, 2)}`,
  // as words these are two
  'numbers that are alike': `session 07\n${first(90, 2, 2, 2)}session 7\n${first(300, 2, 2, 2)}`,
  'one that goes on later': `session 9-1\n${first(100, 1, 1, 1)}session 9-2\n${first(900, 1, 1, 1)}session 9-1\n${first(200, 1, 1, 1)}`,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-times-'));
const shells = ['/bin/sh', '/bin/dash'].filter(f => fs.existsSync(f));
try {
  // only the part of trial.sh that reads the files, on a folder of this computer. It changes nothing
  const sh = fs.readFileSync(new URL('../trial/trial.sh', import.meta.url), 'utf8');
  const from = sh.indexOf('# next to the program, or in the home folder'),
    to = sh.indexOf('# ---- the way back');
  assert(from > 0 && to > from);
  const script = `say() { echo "$*"; }\ndie() { echo "STOP $*"; exit 1; }\n${sh.slice(from, to)}\nmemory() { :; }\ndo_times "$1"`;
  assert(!/\brm |\bmv |>> /.test(script), 'the part that reads only reads');
  const own = path.join(dir, 'apps/home/data/times.txt'),
    user = path.join(dir, 'tv/home/someone/.calm-native/times.txt'),
    other = path.join(dir, 'tv/tmp/.calm-native/times.txt'),
    old = f => f.replace('.txt', '-old.txt'),
    place = f => (f === own ? f : f.slice(dir.length + 3));
  const lay = (files, on) => {
    for (const d of ['apps', 'tv']) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
    fs.mkdirSync(path.dirname(own), { recursive: true });
    for (const [file, text] of files) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    if (on !== undefined) fs.writeFileSync(path.join(dir, 'apps/home/measure'), on);
  };
  const env = { ...process.env, APPS: dir + '/apps', HOME_ID: 'home', R: dir + '/tv' };
  const times = (asked = '') => {
    const said = shells.map(s => spawnSync(s, ['-c', script, 'times', asked], { encoding: 'utf8', env }));
    for (const s of said) assert.equal(s.stdout + s.stderr, said[0].stdout, 'every shell says the same, and no tool complains');
    return said[0].stdout;
  };
  /** Both readers on the files as they lie there. */
  const both = (files, on, asked) => {
    lay(files, on);
    const all = files.map(([name, text]) => ({ name, text }));
    return { said: times(asked), picked: pick(all, asked ?? (on === undefined ? null : session(on))) };
  };
  /** Does trial.sh say the numbers of this session, and no others? */
  const same = (said, s, name) => {
    const line = (start, list, unit) => {
      const wanted = `${start}: middle ${middle(list)}, best ${Math.min(...list)}, longest ${Math.max(...list)} ${unit}, ${list.length} times`;
      if (list.length) assert(said.includes(wanted), `${name}: ${wanted}\n${said}`);
      else assert(!said.includes(start), `${name}: no ${start}\n${said}`);
    };
    line('to its first picture', s.first, 'ms');
    line('to an app to open', s.dock, 'ms');
    line('in front again to a picture', s.return, 'ms');
    line('button to a picture', s.key, 'ms');
    line('memory at the first picture', s.memory, 'KB');
    assert(said.includes(`session ${s.id}, ${s.starts} starts`), said);
    assert.equal(said.includes('starts without a first picture'), s.starts > s.first.length, name);
    assert.equal(said.includes('without an app in the dock'), s.cards.includes(0), name);
    assert.equal(said.includes('the file is full'), s.full, name);
    assert.equal(/(\d+) lines cannot be read/.exec(said)?.[1] ?? '0', String(s.bad), `${name}: ${said}`);
    const moves = s.move.length
      ? `movements: ${s.move.reduce((n, m) => n + m[0], 0)}, ${s.move.reduce((n, m) => n + m[3], 0)} of them`
      : '';
    assert(
      moves
        ? said.includes(moves) && said.includes(`longest ${Math.max(...s.move.map(m => m[2])).toFixed(1)} ms`)
        : !/movements/.test(said),
      said
    );
  };
  for (const [name, text] of Object.entries(FILES))
    for (const s of sessions(text)) {
      const { said, picked } = both([[own, text]], s.id + '\n');
      assert.equal(picked.state, 'ok', name);
      assert.deepEqual(picked.session, s);
      same(said, s, name);
      assert.equal(times(s.id), said, `${name}: asked for by its number`);
    }
  assert.deepEqual(
    sessions(FILES['two sessions']).map(s => s.starts),
    [1, 2]
  );
  assert.deepEqual([sessions(FILES['cut off'])[0].key, sessions(FILES['cut off'])[0].bad], [[14], 1]);
  assert.deepEqual([sessions(FILES['cut off and mended'])[0].key, sessions(FILES['cut off and mended'])[0].bad], [[9], 2]);
  const odd = sessions(FILES['invalid numbers'])[0];
  assert.deepEqual([odd.first, odd.key, odd.dock, odd.return, odd.move.length, odd.bad, odd.full], [[300], [8], [], [], 2, 13, false]);
  const broken = sessions(FILES['a broken number of a session']);
  assert.deepEqual([broken.length, broken[0].first, broken[0].key], [1, [300, 500], [14]]);
  assert.deepEqual(sessions(FILES['one that goes on later'])[0].first, [100, 200]);

  // ---- which file, and which session ----
  const run = (id, ms) => `session ${id}\n${first(ms, 20, 60000, 5)}`;
  const numbers = /first picture: middle/;
  // as in the third review: the old one next to the program, the present one in the user's folder
  const two = [
    [own, run('1-1', 800)],
    [user, run('2-2', 90)],
  ];
  let r = both(two, '2-2\n');
  assert.deepEqual([r.picked.state, r.picked.names, r.picked.session.first], ['ok', [user], [90]]);
  same(r.said, r.picked.session, 'the fallback');
  assert(r.said.includes('from ' + place(user)) && !r.said.includes('800'), r.said);
  assert.deepEqual([sessions(two[0][1])[0].first, both(two, '2-2', '1-1').picked.session.first], [[800], [800]]);
  assert(/middle 800/.test(times('1-1')) && !/middle 90,/.test(times('1-1')), 'the old one when it is asked for');

  // the present one is nowhere: nothing in its place, only what else is there
  r = both(two, '3-3\n');
  assert.deepEqual([r.picked.state, r.picked.session], ['missing', null]);
  assert(/session 3-3 has no times yet/.test(r.said) && !numbers.test(r.said) && !/800|\b90\b/.test(r.said), r.said);
  assert(
    r.said.includes(`session 1-1, starts: 1, in ${place(own)}`) && r.said.includes(`session 2-2, starts: 1, in ${place(user)}`),
    r.said
  );
  r = both([], '3-3\n');
  assert(r.picked.state === 'missing' && /has no times yet/.test(r.said) && !/these are there/.test(r.said), r.said);
  // switched off, or a switch without a number
  r = both(two);
  assert(r.picked.state === 'no session' && /measuring is off/.test(r.said) && /session 2-2/.test(r.said) && !numbers.test(r.said), r.said);
  assert(/no times yet. Run measure/.test(both([]).said));
  for (const bad of ['', 'Film night', '1-1 2-2', '1-1\n2-2\n', '1'.repeat(33)]) {
    r = both(two, bad);
    assert(r.picked.state === 'no session' && /holds no number of a session/.test(r.said) && !numbers.test(r.said), `${bad}: ${r.said}`);
  }
  assert(/^STOP the number of a session/.test(times('1-1;x')) && /^STOP/.test(times('.*')));
  // times from before there were sessions are nobody's
  r = both([[own, 'first 400 up 21 memory 60000\nkey 12\n' + run('2-2', 300)]], '2-2');
  same(r.said, r.picked.session, 'before there were sessions');
  assert(!/400/.test(r.said) && !numbers.test(both([[own, 'first 400 up 21 memory 60000\n']], '2-2').said));

  // one number in two files: said, and never mixed
  r = both(
    [
      [own, run('2-2', 800)],
      [user, run('2-2', 90)],
    ],
    '2-2'
  );
  assert.deepEqual([r.picked.state, r.picked.session, r.picked.names], ['more than one file', null, [own, user]]);
  assert(
    /^NOT ONE MEASUREMENT: session 2-2/m.test(r.said) && /middle 800,.* 1 times/.test(r.said) && /middle 90,.* 1 times/.test(r.said),
    r.said
  );
  assert(r.said.indexOf(place(own)) < r.said.indexOf('middle 800') && r.said.indexOf('middle 800') < r.said.indexOf(place(user)), r.said);
  // the same file seen twice is one
  r = both(
    [
      [user, run('2-2', 90)],
      [other, run('2-2', 90)],
    ],
    '2-2'
  );
  assert(r.picked.state === 'ok' && !/NOT ONE/.test(r.said) && r.said.match(/middle 90,/g).length === 1, r.said);

  // a file that made room: the present session is in the new one, the earlier one is still found
  r = both(
    [
      [own, run('2-2', 90)],
      [old(own), run('1-1', 800) + 'full\n'],
    ],
    '2-2'
  );
  same(r.said, r.picked.session, 'after making room');
  assert(/middle 800/.test(times('1-1')) && /the file is full/.test(times('1-1')));
  assert(!numbers.test(both([[old(own), run('1-1', 800)]], '2-2').said), 'nor is the old file taken for the present one');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- does a start count? ----
const said = {
  ...{
    first: 200.4,
    cards: 2,
    ways: 200.4,
    dock: 200.4,
    usable: 210,
    on: 'dock',
    queued: 200.6,
    handled: 209.9,
    submitted: 213,
    done: true,
  },
  missing: null,
};
const file = (key, own = 201, cards = 2) => pick([{ name: 'a', text: `session 5\n${first(own, 0, 0, cards)}dock ${own}\n${key}` }], '5');
assert.equal(judge(said, file('key 3\n')), 'ok');
const refused = [
  [{}, file(''), 'times.txt has no answered key'],
  [{}, file('key 3\nkey 4\n'), 'times.txt has more than one answered key'],
  [{}, file('key 90\n'), 'times.txt has another time for the key'],
  [{}, file('key 3'), 'times.txt is not that of one whole start'],
  [{}, file('key 3\n', 300), 'times.txt has another first picture'],
  [{}, file('key 3\n', 201, 0), 'times.txt has another first picture'],
  [{ dock: null }, file('key 3\n'), 'times.txt says something else about the dock'],
  [{ dock: 390 }, file('key 3\n'), 'times.txt says something else about the dock'],
  [{}, pick([], '5'), 'times.txt: missing'],
  [{}, pick([{ name: 'a', text: '' }], null), 'times.txt: no session'],
  [
    { handled: null, submitted: null, done: false, missing: 'the press never came to Home' },
    file(''),
    'no answer: the press never came to Home',
  ],
  [{ handled: null }, file('key 3\n'), 'no answer: a time of the press is missing'],
  [{ submitted: 205 }, file('key 3\n'), 'the times of the press are not in order'],
  [{ first: undefined }, file('key 3\n'), 'no picture'],
];
for (const [change, picked, why] of refused) assert.equal(judge({ ...said, ...change }, picked), why);

// ---- the totals, worked out by hand ----
const start = (name, result, first, dock, usable, queued, handled, submitted, own) => ({
  ...{ case: name, result, first, ways: first, dock, usable, queued, handled, submitted, own, cards: dock === first ? 2 : 0 },
});
const sample = [
  start('used', 'ok', 200, 200, 210, 200, 210, 213, 3),
  start('used', 'ok', 220, 220, 260, 220, 224, 229, 5),
  start('used', 'ok', 240, 240, 250, 240, 260, 264, 4),
  start('used', 'ok', 230, 230, null, 230, 238, 240, 2),
  // neither of these two may change a time
  start('used', 'no answer: the press never came to Home', 10, 10, 10, 11, null, null, null),
  start('used', 'times.txt has no answered key', 999, 999, 999, 1000, 1900, 1990, null),
  start('new', 'ok', 190, null, null, 800, 801, 803, 2),
  start('new', 'stopped'),
];
const sum = table(sample);
assert.deepEqual(sum.total, {
  ...{ of: 8, good: 5, silent: 2 },
  why: { 'no answer: the press never came to Home': 1, 'times.txt has no answered key': 1, 'stopped': 1 },
});
const { used, new: fresh } = sum.cases;
assert.deepEqual([used.of, used.good, used.silent, used.cards], [6, 4, 1, [2]]);
assert.deepEqual(used.first, { of: 6, good: 4, middle: 225, worst: 240 }); // 200 220 | 230 240
assert.deepEqual(used.usable, { of: 6, good: 3, middle: 250, worst: 260 }); // 210 250 260
assert.deepEqual(used.waited, { of: 6, good: 4, middle: 9, worst: 20 }); // 4 8 | 10 20
assert.deepEqual(used.drew, { of: 6, good: 4, middle: 3.5, worst: 5 }); // 2 3 | 4 5
assert.deepEqual(used.answered, { of: 6, good: 4, middle: 11.5, worst: 24 }); // 9 10 | 13 24
assert.deepEqual(used.own, { of: 6, good: 4, middle: 3.5, worst: 5 });
assert.deepEqual([fresh.of, fresh.good, fresh.silent, fresh.dock.middle, fresh.answered.worst], [2, 1, 1, null, 3]);
const lines = print(sum).split('\n');
assert.equal(
  lines[2],
  '| used | 4 of 6 | 1 | 2 | 225 (240) | 225 (240) | 225 (240) | 250 (260), in 3 of 4 | 9 (20) | 4 (5) | 12 (24) | 4 (5) |'
);
assert.equal(lines[3], '| new | 1 of 2 | 1 | 0 | 190 (190) | 190 (190) | never | never | 1 (1) | 2 (2) | 3 (3) | 2 (2) |');
assert(lines.includes('8 starts, 5 counted, 2 without an answer. Middle and worst of those that counted, in ms.'));
assert(lines.includes('- 1 × times.txt has no answered key'));

// ---- 4000 times away and back while the service goes: counted by what happened, not by how long it took ----
const NEED = { rounds: 4000, before: 200, after: 1000 },
  CLOCK = 1_766_000_000_000;
/** Rounds that begin at these times (ms after the start of Home), and what the probe says about them. */
const rounds = begins => {
  const log = begins.map(t => [t, t + 0.1, t + 0.5, t + 0.6, t + 0.9]);
  return { log, clock: [CLOCK, CLOCK + 0.4], returns: log.map(t => t[2] - t[1]), keys: log.map(t => t[4] - t[3]) };
};
const evenly = (n, from, step) => Array.from({ length: n }, (_, i) => from + i * step);
const at = (asked, gone) => ({ asked: CLOCK + asked, gone: gone === null ? null : CLOCK + gone });
const counted = (run, stop) => {
  const s = sides(run, stop, NEED);
  return [s.before, s.between, s.after, s.across, s.why.join('; ')];
};
// one round in 1.25 ms from 200 ms on: at 2000 the 1440 that began by 1998.75 are over, the 41 until 2050 are neither
const mixed = rounds(evenly(4000, 200, 1.25));
assert.deepEqual(counted(mixed, at(2000.5, 2050.5)), [1440, 41, 2519, 1481, '']);
// the same by hand, one after the other
{
  let [b, a] = [0, 0];
  for (let i = 0; i < 4000; i++) {
    if (200 + i * 1.25 + 0.9 < 2000.5) b++;
    if (200 + i * 1.25 > 2050.5) a++;
  }
  assert.deepEqual([b, a], [1440, 2519]);
}
// the same time in all, but every return came before the service went, and Home only waited after the last one: 5.2 s either way
const idle = rounds([...evenly(3999, 200, 0.91), 3839.1]);
assert.deepEqual(counted(idle, at(4000, 4050)), [4000, 0, 0, null, 'only 0 rounds after it had gone']);
// fast with the service and slow without it, and the other way round: the time alone would say half and half
assert.deepEqual(counted(rounds([...evenly(3500, 0, 1), ...evenly(500, 3500, 7)]), at(3500, 3500.5)).slice(0, 3), [3500, 1, 499]);
assert.deepEqual(counted(rounds([...evenly(500, 0, 7), ...evenly(3500, 3500, 1)]), at(3500, 3500.5)), [500, 1, 3499, 501, '']);
// Home was late, so the service went before anything was counted
assert.equal(counted(rounds(evenly(4000, 2500, 1)), at(2000, 2050))[4], 'only 0 rounds before the service was asked to end');
for (const [name, run, stop, why] of [
  ['a service that never ends', mixed, at(2000, null), /did not end/],
  ['one that nobody asked', mixed, { asked: null, gone: null }, /never asked/],
  ['one that was gone before', mixed, at(2000, 1000), /gone before/],
  ['a stop after the last round', mixed, at(5300, 5350), /only 0 rounds after/],
  ['a round that is missing', { ...mixed, log: mixed.log.slice(1) }, at(2000, 2050), /3999 rounds instead of 4000/],
  ['a round that is there twice', { ...mixed, log: mixed.log.with(9, mixed.log[8]) }, at(2000, 2050), /round 10 /],
  ['two in the wrong order', { ...mixed, log: mixed.log.with(9, mixed.log[10]).with(10, mixed.log[9]) }, at(2000, 2050), /round 11 /],
  ['a time that is missing', { ...mixed, log: mixed.log.with(9, [...mixed.log[9].slice(0, 4), null]) }, at(2000, 2050), /round 10 /],
  ['a press of another round', { ...mixed, keys: mixed.keys.with(9, 5) }, at(2000, 2050), /round 10 /],
  ['a press without an answer', { ...mixed, keys: mixed.keys.slice(1) }, at(2000, 2050), /one answered press/],
  ['a clock that was set', { ...mixed, clock: [CLOCK, CLOCK + 3600000] }, at(2000, 2050), /clock/],
  ['nothing at all', {}, at(2000, 2050), /0 rounds/],
])
  assert.match(counted(run, stop)[4], why, name);
console.log(
  `Times: ${Object.keys(FILES).length} files and every choice of a session read alike by trial.sh and tools/numbers.mjs, ${refused.length} starts refused, a table worked out by hand`
);
