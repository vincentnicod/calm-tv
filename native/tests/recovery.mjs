// What must not go wrong when a trial is undone: other people's apps, broken copies, interruptions, wrong answers. Runs on the made-up TV of
// tv.mjs, always with the script being worked on unless --packaged is given. Nothing contacts a TV.
//   node tests/recovery.mjs [target/candidate] [--packaged] [--only R01b] [--part 1/3]
import fs from 'node:fs';
import path from 'node:path';
import { CALM, LIVE, LUMA, NATIVE, bin, clear, cutUpdate, differ, digest, faulty, light, nth, sh, subject, tmp, tv, write } from './tv.mjs';

const args = process.argv.slice(2);
const take = (name, value) => {
  const i = args.indexOf(name);
  return i < 0 ? null : args.splice(i, value ? 2 : 1).at(-1);
};
const only = take('--only', true),
  [part, parts] = (take('--part', true) || '1/1').split('/').map(Number),
  packaged = take('--packaged');
const { candidate } = subject(packaged ? args : ['--working', ...args]);
light.on = true;
let bad = 0,
  good = 0;
const ok = (fine, name, more = '') => {
  console.log((fine ? 'ok   ' : 'FAIL ') + name + (fine ? '' : '\n' + more));
  if (fine) good++;
  else bad++;
};
const cases = [];
/** A case: the task it belongs to, what it is about, and what it does. */
const about = (task, name, fn) => cases.push({ task, name, fn });
const DATA = 'media/developer/apps/usr/palm';
/** Undo where program files were changed by somebody else: it leaves them, says so with a code, and puts them back only with that code. */
const undoAll = (t, more) => {
  const now = f => (fs.existsSync(t.at(f)) ? fs.readFileSync(t.at(f), 'latin1') : null),
    start = new Map([...t.all().keys()].filter(f => !NEW.test(f) && !/homechooser/.test(f)).map(f => [f, now(f)]));
  const first = t.run('undo', more),
    code = (/trial\.sh undo ([0-9a-f]{8})$/m.exec(first.text) || /the copy: undo ([0-9a-f]{8})/.exec(first.text) || [])[1];
  ok(
    (first.code === 4 || first.code === 1) && code && [...start].every(([f, text]) => now(f) === text),
    'without a code undo leaves what somebody else changed',
    first.text
  );
  return t.run('undo ' + code, more);
};
const NEW = /com\.cleanyourtv\.(calm\.native|live)\//;
const asked = (t, what) =>
  t
    .calls()
    .split('\n')
    .filter(l => what.test(l)).length;
const CHANGES = /dev\/install|dev\/remove|closeByAppId|launch/;
const same = (a, t, skip) => {
  const d = differ(a, t.all()).filter(f => !skip || !skip.test(f));
  return { yes: !d.length, text: d.join('\n') };
};

// ---- R01b: an app that was here before is never taken for one of the trial
for (const [name, put] of [
  [
    'Live TV 0.9.1',
    [
      [`applications/${LIVE}/appinfo.json`, JSON.stringify({ id: LIVE, version: '0.9.1' })],
      [`applications/${LIVE}/data/own.txt`, 'a sentinel nobody else has'],
    ],
  ],
  [
    'another native Home',
    [
      [`applications/${NATIVE}/appinfo.json`, JSON.stringify({ id: NATIVE, version: '0.0.9' })],
      [`applications/${NATIVE}/data/profile.json`, '{"own":1}'],
    ],
  ],
  ['only a package folder of Live TV', [[`packages/${LIVE}/packageinfo.json`, '{}']]],
  ['only a package folder of the native Home', [[`packages/${NATIVE}/packageinfo.json`, '{}']]],
  ['only the data of Live TV', [[`applications/${LIVE}/data/own.txt`, 'left behind']]],
  ['only the data of the native Home', [[`applications/${NATIVE}/data/profile.json`, '{"left":"behind"}']]],
])
  about('R01b', name, () => {
    const t = tv(candidate);
    for (const [f, text] of put) write(t.at(DATA, f), text);
    const before = t.all();
    const r = t.run('save');
    ok(
      !r.good && /was not installed by this trial/.test(r.text) && r.text.includes(put[0][0].split('/').slice(0, 2).join('/')),
      `${name}: save refuses and names it`,
      r.text
    );
    ok(!fs.existsSync(path.join(t.T, 'before')) && !fs.existsSync(path.join(t.T, 'before.new')), 'no copy that could be mistaken for one');
    const more = ['add', 'undo'].map(step => t.run(step));
    ok(
      more.every(m => !m.good) && !asked(t, CHANGES),
      'nothing is installed, closed or removed after it',
      more.map(m => m.text).join('') + t.calls()
    );
    ok(same(before, t).yes, 'every file is the same', same(before, t).text);
  });

// ---- R59: LG's installer leaves the folder of a package behind, empty
const PLACES = [NATIVE, LIVE].map(id => `${DATA}/packages/${id}`);
const left = t => PLACES.filter(p => fs.lstatSync(t.at(p), { throwIfNoEntry: false }));
about('R59', 'one trial after another', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  const r = t.run('undo');
  ok(r.good || r.code === 3, 'undo ends', r.text);
  ok(!left(t).length, 'and leaves no empty folder of the two packages', left(t).join('\n'));
  const two = t.folder('calm-trial-2', candidate);
  ok(two.run('save').good && two.run('add').good, 'the next trial begins');
  two.run('undo');
  ok(!left(t).length, 'and ends as clean', left(t).join('\n'));
});
about('R59', 'empty folders of an earlier script', () => {
  const t = tv(candidate);
  for (const p of PLACES) fs.mkdirSync(t.at(p), { recursive: true });
  const r = t.run('save'),
    more = t.run('add');
  ok(r.good && more.good, 'save passes over them, and add installs', r.text + more.text);
  t.run('undo');
  ok(!left(t).length, 'undo takes them along', left(t).join('\n'));
});
about('R59', 'the power goes between the removal and its end', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  // the app is gone, its empty folder is there, and the note still says that the removal is under way
  const note = path.join(t.T, 'record', LIVE);
  fs.writeFileSync(note, fs.readFileSync(note, 'utf8').replace('added', 'removing'));
  fs.rmSync(t.at(`${DATA}/applications/${LIVE}`), { recursive: true });
  for (const f of fs.readdirSync(t.at(PLACES[1]))) fs.rmSync(t.at(`${PLACES[1]}/${f}`));
  const r = t.run('undo');
  ok((r.good || r.code === 3) && !left(t).length, 'the next undo finishes it', r.text + left(t).join('\n'));
});
about('R59', 'a file that the installer leaves', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  const r = t.run('undo', { LEAVES: 'packageinfo.json' });
  ok(left(t).length === 2 && fs.readFileSync(t.at(`${PLACES[0]}/packageinfo.json`), 'utf8') === 'left', 'is not deleted', r.text);
  const s = t.folder('calm-trial-2', candidate).run('save');
  ok(!s.good && PLACES.every(p => s.text.includes(p)), 'and stops the next trial, which names it', s.text);
});
for (const [name, make] of [
  ['a hidden file', p => write(path.join(p, '.own'), 'own')],
  ['an empty folder inside', p => fs.mkdirSync(path.join(p, 'inside'), { recursive: true })],
  ['a link to an empty folder', p => (fs.mkdirSync(p + '.else', { recursive: true }), fs.symlinkSync(p + '.else', p))],
])
  about('R59', name, () => {
    const t = tv(candidate);
    make(t.at(PLACES[1]));
    const r = t.run('save');
    ok(!r.good && r.text.includes(PLACES[1]) && left(t).length === 1, `${name}: save still refuses and leaves it`, r.text);
  });

// ---- R01c: the trial knows what it installed, and stops at anything else
const foreign = id => ({
  [`${DATA}/applications/${id}/appinfo.json`]: JSON.stringify({ id, version: '0.9.1' }),
  [`${DATA}/applications/${id}/data/own.txt`]: 'a sentinel nobody else has',
});
const own = (t, id) => fs.readFileSync(t.at(DATA, 'applications', id, 'data/own.txt'), 'utf8') === 'a sentinel nobody else has';
const record = (t, id) => {
  const f = path.join(t.T, 'record', id);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(' ')[0] : 'none';
};
about('R01c', 'what is written down', () => {
  const t = tv(candidate);
  t.run('save');
  ok(
    record(t, NATIVE) === 'none' && fs.readFileSync(path.join(t.T, 'before/id'), 'utf8').length === 17,
    'nothing before add, and the copy has a name'
  );
  const r = t.run('add');
  ok(r.good && record(t, NATIVE) === 'added' && record(t, LIVE) === 'added', 'both are written down as added', r.text);
  ok(/calm-home/.test(fs.readFileSync(path.join(t.T, 'record', NATIVE + '.files'), 'utf8')), 'with their files');
  ok((fs.statSync(path.join(t.T, 'record')).mode & 0o77) === 0, 'readable by root only');
});
for (const id of [NATIVE, LIVE])
  about('R01c', `${id} appears between save and add`, () => {
    const t = tv(candidate);
    t.run('save');
    for (const [f, text] of Object.entries(foreign(id))) write(t.at(f), text);
    const before = t.all(),
      r = t.run('add');
    ok(!r.good && r.text.includes(id) && /left alone/.test(r.text), 'add stops and names it', r.text);
    ok(!asked(t, CHANGES) && same(before, t).yes, 'nothing is installed, not even the other one', t.calls());
  });
about('R01c', 'Live TV appears between the two installations', () => {
  const t = tv(candidate);
  t.run('save');
  const r = t.run('add', { THEN: JSON.stringify({ after: 'install ' + NATIVE, write: foreign(LIVE) }) });
  ok(!r.good && r.text.includes(LIVE) && /undo takes it back/.test(r.text), 'add stops before the second', r.text);
  ok(asked(t, /dev\/install/) === 1 && own(t, LIVE), 'and does not install over it', t.calls());
  ok(record(t, NATIVE) === 'added' && record(t, LIVE) === 'none', 'the record says what happened so far');
  const again = t.run('add');
  ok(!again.good && asked(t, /dev\/install/) === 1 && own(t, LIVE), 'a second add stops at the same place', again.text);
  fs.rmSync(path.join(t.apps, LIVE), { recursive: true });
  ok(t.run('add').good && asked(t, /dev\/install/) === 2 && record(t, LIVE) === 'added', 'once it is gone, add goes on where it was');
});
about('R01c', 'another native Home replaces ours before the second installation', () => {
  const t = tv(candidate);
  t.run('save');
  const r = t.run('add', {
    THEN: JSON.stringify({ after: 'install ' + LIVE, write: { [`${DATA}/applications/${NATIVE}/calm-home`]: 'another build' } }),
  });
  ok(r.good, 'add itself is done', r.text);
  const again = t.run('add');
  ok(
    !again.good && again.text.includes(NATIVE) && asked(t, /dev\/install/) === 2,
    'the next add sees that it is not ours any more',
    again.text
  );
});
about('R01c', 'an installation that broke off', () => {
  const t = tv(candidate);
  t.run('save');
  let r = t.run('add', { FAIL: LIVE });
  ok(!r.good && record(t, LIVE) === 'adding', 'is written down as begun', r.text);
  // some of its files arrived, unchanged
  write(t.at(DATA, 'applications', LIVE, 'appinfo.json'), JSON.stringify({ id: LIVE, version: '0.1.0' }));
  r = t.run('add');
  ok(r.good && record(t, LIVE) === 'added', 'and finished by the next add', r.text);
  const u = tv(candidate);
  u.run('save');
  u.run('add', { FAIL: LIVE });
  write(u.at(DATA, 'applications', LIVE, 'appinfo.json'), JSON.stringify({ id: LIVE, version: '0.1.0' }));
  write(u.at(DATA, 'applications', LIVE, 'index.html'), 'somebody else');
  const count = asked(u, /dev\/install/);
  r = u.run('add');
  ok(!r.good && asked(u, /dev\/install/) === count && r.text.includes(LIVE), 'unless a file in it is not ours', r.text);
});

// ---- R01d: undo removes only what the trial installed
const calledFor = (t, id) => asked(t, new RegExp(`(remove|closeByAppId) ${id.replace(/\./g, '\\.')}$`));
about('R01d', 'the usual way', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add');
  const r = t.run('undo');
  ok(
    r.good && same(start, t).yes && calledFor(t, NATIVE) === 2 && calledFor(t, LIVE) === 2,
    'both apps are closed and removed once',
    r.text + t.calls()
  );
  ok(record(t, NATIVE) === 'removed' && record(t, LIVE) === 'removed', 'and written down as removed');
  t.run('undo');
  ok(calledFor(t, NATIVE) + calledFor(t, LIVE) === 4, 'a second undo asks for nothing more');
  for (const [f, text] of Object.entries(foreign(LIVE))) write(t.at(f), text);
  const later = t.run('undo');
  ok(
    later.code === 4 && own(t, LIVE) && later.text.includes('added new applications/' + LIVE),
    'an app of the same name installed after the undo is left alone',
    later.text
  );
});
about('R01d', 'an app the person already removed', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  for (const d of ['applications', 'packages']) fs.rmSync(t.at(DATA, d, LIVE), { recursive: true, force: true });
  const r = t.run('undo');
  ok(
    r.good && r.text.includes(LIVE + ' is already gone') && !calledFor(t, LIVE),
    'is called already gone and not asked for',
    r.text + t.calls()
  );
});
about('R01d', 'the second app fails', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add', { FAIL: LIVE });
  const r = t.run('undo');
  ok(r.good && same(start, t).yes && !calledFor(t, LIVE), 'the first is removed, the one that never came is not asked for', r.text);
});
about('R01d', 'an app that cannot be removed', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add');
  let r = t.run('undo', { FAIL: LIVE });
  ok(!r.good && r.text.includes(LIVE + ' could not be removed') && record(t, LIVE) === 'removing', 'undo stops and says which', r.text);
  fs.rmSync(path.join(t.apps, LIVE, 'index.html'));
  r = t.run('undo');
  ok(r.good && same(start, t).yes, 'the next undo finishes, also when it was removed half way', r.text);
});
for (const id of [NATIVE, LIVE])
  about('R01d', `another build in place of ${id}`, () => {
    const t = tv(candidate);
    t.run('save');
    t.run('add');
    fs.rmSync(path.join(t.apps, id), { recursive: true });
    for (const [f, text] of Object.entries(foreign(id))) write(t.at(f), text);
    const r = t.run('undo'),
      other = id === LIVE ? NATIVE : LIVE;
    ok(
      !r.good && own(t, id) && !calledFor(t, id) && r.text.includes(id + ' stays') && /NOT FINISHED/.test(r.text),
      'it stays and is named',
      r.text
    );
    ok(!t.has(other) && calledFor(t, other) === 2, 'the other one, which is ours, is removed');
  });
about('R01d', 'the same files with another version', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  const f = path.join(t.apps, LIVE, 'appinfo.json');
  write(f, fs.readFileSync(f, 'utf8').replace('"0.1.0"', '"0.1.1"'));
  const r = t.run('undo');
  ok(!r.good && t.has(LIVE) && !calledFor(t, LIVE), 'is another build and stays', r.text);
});
about('R01d', 'a missing record', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  fs.rmSync(path.join(t.T, 'record', NATIVE));
  const r = t.run('undo');
  ok(!r.good && t.has(NATIVE) && !calledFor(t, NATIVE) && !t.has(LIVE), 'an app without a record is of unknown origin and stays', r.text);
});
about('R01d', 'a trial folder from an earlier trial', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  t.run('undo');
  // a new copy, while the record is still the one of before; then somebody installs the same apps
  fs.rmSync(path.join(t.T, 'before'), { recursive: true });
  write(path.join(t.T, 'record', LIVE), `added ${'0'.repeat(16)}\n`);
  t.run('save');
  for (const [f, text] of Object.entries(foreign(LIVE))) write(t.at(f), text);
  const r = t.run('undo');
  ok(!r.good && own(t, LIVE) && r.text.includes(LIVE + ' stays'), 'its record does not count for the new copy', r.text);
});

// ---- R01: twice there and back, whichever Home was chosen
for (const [name, chosen] of [
  ['Classic', CALM],
  ['Luma', LUMA],
  ['LG’s Home', null],
])
  about('R01', `twice there and back with ${name} chosen`, () => {
    const t = tv(candidate, chosen),
      start = t.all();
    t.run('save');
    for (const round of [1, 2]) {
      const calls = asked(t, /./);
      const add = t.run('add');
      ok(
        add.good && t.chosen() === chosen && !differ(start, t.all()).filter(f => !f.includes(NATIVE) && !f.includes(LIVE)).length,
        `round ${round}: add changes only its own two apps`,
        add.text
      );
      t.choose(NATIVE);
      const undo = t.run('undo');
      ok(
        undo.good && t.chosen() === chosen && same(start, t).yes,
        `round ${round}: undo brings back every file and ${name}`,
        undo.text + same(start, t).text
      );
      ok(
        asked(t, /./) - calls === 6 && asked(t, /dev\/install/) === 2 * round,
        `round ${round}: each app is installed, closed and removed once`,
        t.calls()
      );
    }
  });

// ---- R02a: a copy has its name only when it is complete
const cut = 'for a in "$@"; do case "$a" in *.tgz) f=$a ;; esac; done';
for (const [name, programs, says] of [
  ['the service cannot be copied', { tar: nth(1, 'czf*service.tgz*') }, null],
  [
    'the service can never be copied',
    { tar: 'case "$*" in czf*service.tgz*) exit 2 ;; esac; exec $REAL "$@"' },
    /service could not be copied/,
  ],
  ['the apps can never be copied', { tar: 'case "$*" in czf*apps.tgz*) exit 2 ;; esac; exec $REAL "$@"' }, /apps could not be copied/],
  [
    'the archive is cut short without an error',
    { tar: `$REAL "$@" || exit; ${cut}; case "$1 $f" in czf*service.tgz) head -c 100000 "$f" > "$f.x"; mv "$f.x" "$f" ;; esac` },
    /unpacked again/,
  ],
  [
    'the archive lacks a file without an error',
    {
      tar: 'case "$*" in czf*service.tgz*) f=$2; shift 2; exec $REAL czf "$f" --exclude=cleanyourtv/live.js "$@" ;; esac; exec $REAL "$@"',
    },
    /does not hold what is there/,
  ],
  [
    'a full disk while the archive is written',
    { tar: `case "$*" in czf*apps.tgz*) ${cut}; echo half > "$f"; echo "No space left on device" >&2; exit 1 ;; esac; exec $REAL "$@"` },
    /apps could not be copied/,
  ],
  ['the chosen Home cannot be copied', { cp: 'exit 1' }, /chosen Home could not be copied/],
  ['a file cannot be read for its checksum', { sha256sum: 'exit 1' }, /do not match|could not be listed/],
  [
    'the finished copy cannot be put in place',
    { mv: 'case "$*" in *before.new*) exit 1 ;; esac; exec $REAL "$@"' },
    /could not be put in its place/,
  ],
])
  about('R02a', name, () => {
    const t = tv(candidate),
      before = t.all();
    let r = t.run('save', faulty(programs));
    if (!says)
      return ok(
        r.good && /try 1/.test(r.text) && fs.existsSync(path.join(t.T, 'before/id')),
        `${name} once: the second try is the copy`,
        r.text
      );
    ok(!r.good && says.test(r.text) && !fs.existsSync(path.join(t.T, 'before')), `${name}: no copy, and it says why`, r.text);
    r = t.run('add');
    ok(!r.good && !asked(t, CHANGES) && same(before, t).yes, 'nothing can be installed on the strength of it', r.text);
    r = t.run('save');
    ok(r.good && !fs.existsSync(path.join(t.T, 'before.new')), 'a later save works', r.text);
    const kept = fs.readFileSync(path.join(t.T, 'before/SHA256SUMS'), 'utf8');
    t.run('save', faulty(programs));
    ok(
      fs.readFileSync(path.join(t.T, 'before/SHA256SUMS'), 'utf8') === kept && t.run('save').good,
      'and is not touched by one that goes wrong later'
    );
  });
about('R02a', 'which Home was chosen', () => {
  const home = t => fs.readFileSync(path.join(t.T, 'before/home'), 'utf8').trim();
  let t = tv(candidate, null);
  t.run('save');
  ok(home(t) === 'absent' && !fs.existsSync(path.join(t.T, 'before/chosen')), 'none is written down as none');
  t = tv(candidate, LUMA);
  t.run('save');
  ok(home(t) === 'chosen' && fs.readFileSync(path.join(t.T, 'before/chosen'), 'utf8') === LUMA + '\n', 'Luma as Luma');
});
about('R02a', 'a copy that is damaged later', () => {
  for (const f of ['service.tgz', 'apps.tgz', 'boot.tgz', 'state', 'home', 'chosen', 'id', 'size', 'SHA256SUMS']) {
    const t = tv(candidate);
    t.run('save');
    const list = path.join(t.T, 'before', f);
    if (f === 'state') fs.rmSync(list);
    else if (f === 'SHA256SUMS')
      write(
        list,
        fs.readFileSync(list, 'utf8').replace(/^./, c => (c === '0' ? '1' : '0'))
      );
    else fs.appendFileSync(list, 'x');
    const before = t.all(),
      r = ['save', 'add', 'undo', 'compare'].map(step => t.run(step));
    ok(r.every(x => !x.good) && !asked(t, CHANGES) && same(before, t).yes, `${f}: no step uses it`, r.map(x => x.text).join(''));
  }
});

// ---- R02b: undo looks at everything it will need before it changes anything
const MOVES = /pkill|systemctl/;
const programs = t => (fs.existsSync(t.env.CALLS + '.programs') ? fs.readFileSync(t.env.CALLS + '.programs', 'utf8') : '');
/** A TV in the middle of a trial: both apps, the new service, the native Home chosen. */
const usedBefore = new Map();
const inUse = (chosen = CALM, prepare = null) => {
  const key = chosen + (prepare ? ' ' + prepare.name : '');
  if (!usedBefore.has(key)) usedBefore.set(key, startUse(chosen, prepare));
  const first = usedBefore.get(key),
    t = tv(candidate, chosen, first);
  t.start = first.start;
  // the copy in before/ names the folder of the first TV in its link: here it is another one
  remade(t, b =>
    repack(b, 'boot.tgz', d => {
      const link = path.join(d, 'init.d/10-cleanyourtv-home'),
        to = fs.readlinkSync(link).replace(first.R, t.R);
      fs.rmSync(link);
      fs.symlinkSync(to, link);
      const other = path.join(d, 'init.d/15-cleanyourtv-debloat');
      fs.rmSync(other);
      fs.symlinkSync(to.replace('10-cleanyourtv-home', '15-cleanyourtv-debloat'), other);
    })
  );
  return t;
};
const startUse = (chosen, prepare) => {
  const t = tv(candidate, chosen);
  if (prepare) prepare(t); // before anything is saved
  t.start = t.all();
  t.run('save');
  t.run('add');
  t.run('service');
  t.choose(NATIVE);
  fs.rmSync(t.env.CALLS, { force: true });
  fs.rmSync(t.env.CALLS + '.programs', { force: true });
  return t;
};
/** The copy with something changed in it that its own checksums do not show, as if it had been made that way. */
const remade = (t, change) => {
  const b = path.join(t.T, 'before');
  change(b);
  const names = fs.readdirSync(b).filter(f => f !== 'SHA256SUMS');
  write(path.join(b, 'SHA256SUMS'), names.map(f => `${digest(path.join(b, f))}  ${f}\n`).join(''));
};
const repack = (b, name, change) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'repack-'));
  sh('tar', ['xzpf', path.join(b, name), '-C', dir]);
  change(dir);
  sh('tar', ['czf', path.join(b, name), '-C', dir, ...fs.readdirSync(dir)]);
};
const df = kb => `echo "Filesystem 1K-blocks Used Available Use% Mounted"; echo "/dev/x 1000000 1 ${kb} 1% /media"`;
for (const [name, spoil, says, more] of [
  ['an archive that is damaged', t => fs.appendFileSync(path.join(t.T, 'before/apps.tgz'), 'x'), /no complete copy/],
  [
    'an archive cut short, with fitting checksums',
    t => remade(t, b => fs.truncateSync(path.join(b, 'service.tgz'), 50000)),
    /cannot be unpacked/,
  ],
  [
    'a program file missing in it',
    t => remade(t, b => repack(b, 'service.tgz', d => fs.rmSync(path.join(d, 'cleanyourtv/helper.js')))),
    /does not hold what was noted/,
  ],
  [
    'a file in it that nobody noted',
    t => remade(t, b => repack(b, 'apps.tgz', d => write(path.join(d, 'applications', CALM, 'more.js'), 'x'))),
    /does not hold what was noted/,
  ],
  [
    'another mode in it',
    t => remade(t, b => repack(b, 'service.tgz', d => fs.chmodSync(path.join(d, 'cleanyourtv/vpn.sh'), 0o600))),
    /does not hold what was noted/,
  ],
  ['no note of the Home from before', t => fs.rmSync(path.join(t.T, 'before/home')), /no complete copy/],
  ['the Home from before not readable', t => fs.chmodSync(path.join(t.T, 'before/chosen'), 0), /no complete copy/],
  [
    'the Home from before not installed any more',
    t => fs.rmSync(path.join(t.apps, LUMA), { recursive: true }),
    /is not installed any more/,
    { chosen: LUMA },
  ],
  ['too little room', () => {}, /not enough room/, { env: () => faulty({ df: df(3000) }) }],
  [
    'the service on another disk',
    () => {},
    /another disk/,
    {
      env: () =>
        faulty({ df: 'case "$2" in *cleanyourtv) d=/dev/y ;; *) d=/dev/x ;; esac; echo Filesystem; echo "$d 1000000 1 900000 1% /media"' }),
    },
  ],
  [
    'no place to work in',
    () => {},
    /cannot write to/,
    { env: () => faulty({ mkdir: 'case "$*" in *.calm-trial) exit 1 ;; esac; exec $REAL "$@"' }) },
  ],
  ['the chosen Home not writable', t => fs.chmodSync(t.at('var/lib/webosbrew/homechooser'), 0o500), /cannot be written/],
  [
    'a file on the TV that cannot be read',
    t => fs.chmodSync(path.join(t.D, 'live.js'), 0),
    /NOT VERIFIED/,
    { unreadable: 'media/developer/cleanyourtv/live.js' },
  ],
])
  about('R02b', name, () => {
    const o = more || {},
      t = inUse(o.chosen);
    spoil(t);
    const readable = () => {
      if (o.unreadable) fs.chmodSync(t.at(o.unreadable), 0o644);
      const all = t.all();
      if (o.unreadable) fs.chmodSync(t.at(o.unreadable), 0);
      return all;
    };
    const before = readable(),
      r = t.run('undo', o.env ? o.env() : {});
    ok(!r.good && says.test(r.text), `${name}: undo stops`, r.text);
    const now = readable();
    ok(
      !differ(before, now).length && !t.calls() && !MOVES.test(programs(t)) && t.chosen() === NATIVE,
      'before it closes, removes, moves or stops anything',
      differ(before, now).join('\n') + t.calls() + programs(t)
    );
    ok(!fs.existsSync(t.at('media/developer/.calm-trial')), 'and leaves nothing lying around');
    fs.chmodSync(t.at('var/lib/webosbrew/homechooser'), 0o755);
  });

// ---- R02c: first a Home that works, then the native one goes
for (const [name, chosen] of [
  ['Classic', CALM],
  ['Luma', LUMA],
  ['LG’s Home', null],
])
  about('R02c', `${name} was chosen`, () => {
    const t = tv(candidate, chosen);
    t.run('save');
    t.run('add');
    t.choose(NATIVE);
    fs.rmSync(t.env.CALLS);
    // the installer notes which Home is chosen at the moment it removes something
    const r = t.run('undo', { NOTE_HOME: '1' });
    ok(r.good && t.chosen() === chosen, `${name} is Home again`, r.text);
    ok(
      new RegExp(`remove ${NATIVE.replace(/\./g, '\\.')} home=${chosen || 'none'}$`, 'm').test(t.calls()),
      'before the native Home is removed',
      t.calls()
    );
  });
const HOME = '*homechooser/home*';
for (const [name, programs, chosen] of [
  ['the choice cannot be copied', { cp: `case "$*" in ${HOME}) exit 1 ;; esac; exec $REAL "$@"` }, CALM],
  ['the choice cannot be renamed', { mv: `case "$*" in ${HOME}) exit 1 ;; esac; exec $REAL "$@"` }, CALM],
  [
    'the choice is written but reads back differently',
    { mv: `$REAL "$@" || exit; case "$*" in ${HOME}) echo com.somebody.else >> "$3" ;; esac` },
    LUMA,
  ],
  ['the choice cannot be deleted', { rm: `case "$*" in ${HOME}) exit 1 ;; esac; exec $REAL "$@"` }, null],
])
  about('R02c', name, () => {
    const t = tv(candidate, chosen);
    t.run('save');
    t.run('add');
    t.choose(NATIVE);
    let r = t.run('undo', faulty(programs));
    ok(
      !r.good && /could not be put back/.test(r.text) && t.has(NATIVE) && t.has(LIVE) && !asked(t, /remove|close/),
      `${name}: both apps stay installed`,
      r.text
    );
    if (/differently/.test(name)) t.choose(NATIVE);
    r = t.run('undo');
    ok(r.good && t.chosen() === chosen && !t.has(NATIVE), 'the next undo finishes', r.text);
  });
about('R02c', 'the Home from before is gone', () => {
  const t = tv(candidate, LUMA);
  t.run('save');
  t.run('add');
  t.choose(NATIVE);
  fs.rmSync(path.join(t.apps, LUMA), { recursive: true });
  let r = t.run('undo');
  ok(!r.good && t.has(NATIVE) && t.chosen() === NATIVE && r.text.includes(LUMA), 'undo stops and the native Home stays', r.text);
  t.choose(CALM);
  r = t.run('undo');
  ok(
    !t.has(NATIVE) && t.chosen() === CALM && r.code === 4,
    'with another Home chosen by hand it goes on, and says that Luma is missing',
    r.text
  );
});
about('R02c', 'Classic is the Home from before and its app is damaged', () => {
  const t = tv(candidate);
  const start = t.all();
  t.run('save');
  t.run('add');
  t.choose(NATIVE);
  fs.rmSync(path.join(t.apps, CALM), { recursive: true });
  const r = undoAll(t);
  ok(r.good && t.chosen() === CALM && same(start, t).yes, 'it comes back from the copy first', r.text);
});
about('R02c', 'the person chose Luma in the meantime', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  t.choose(LUMA);
  const r = t.run('undo');
  ok(
    r.code === 3 && t.chosen() === LUMA && !t.has(NATIVE) && !MOVES.test(programs(t)),
    'Luma stays, and nothing else is touched for it',
    r.text
  );
});

// ---- R02d: put back by renaming, in steps that can be interrupted anywhere
/** Everything of the TV as before, apart from what is kept on purpose. */
const KEPT = /cleanyourtv\/(backup|native)\/|cleanyourtv\/config\.json$/;
const steps = t => fs.readFileSync(path.join(t.T, 'record/steps'), 'utf8');
about('R02d', 'only what differs is put back', () => {
  const t = inUse();
  const inode = f => fs.statSync(path.join(t.D, f)).ino,
    app = f => fs.statSync(t.at(DATA, f)).ino,
    same3 = () => [inode('config.json'), inode('usage.json'), app(`applications/${CALM}`)].join(),
    untouched = same3(),
    held = fs.openSync(path.join(t.D, 'inputhook/libinputhookpp.so'), 'r'),
    loaded = fs.readFileSync(path.join(t.D, 'inputhook/libinputhookpp.so'));
  const r = t.run('undo');
  ok(r.code === 3 && same(t.start, t, KEPT).yes, 'the service of before is back', r.text + same(t.start, t, KEPT).text);
  ok(untouched === same3(), 'settings and apps that did not differ are the same files on the disk');
  const now = Buffer.alloc(loaded.length);
  fs.readSync(held, now, 0, now.length, 0);
  ok(now.equals(loaded), 'an open library keeps its content');
  ok(
    /service: \d+ files/.test(steps(t)) &&
      steps(t).includes('applications/com.cleanyourtv.manager') &&
      !steps(t).includes('applications/com.cleanyourtv.calm\n') &&
      /all program files/.test(steps(t)),
    'each step is written down',
    steps(t)
  );
  ok(
    /pkill .*watchdog/.test(programs(t)) && fs.existsSync(path.join(t.T, 'replaced/1/cleanyourtv/native.js')),
    'the service was stopped for it, and its newer files are kept',
    programs(t)
  );
});
// each kind of rename once: it fails, or it is the last thing that happens
const POINTS = [
  ['the first service file', '*.calm-trial/cleanyourtv/*', 1],
  ['the twentieth service file', '*.calm-trial/cleanyourtv/*', 20],
  ['the first newer service file moved aside', '*replaced/1/cleanyourtv/*', 1],
  ['the first app moved aside', '*replaced/1/applications/*', 1],
  ['the first app put in place', '*.calm-trial/applications/*', 1],
  ['the second app put in place', '*.calm-trial/applications/*', 2],
  ['the service folder moved aside', '*replaced/1/services/*', 1],
  ['the service folder put in place', '*.calm-trial/services/*', 1],
];
for (const [name, pattern, at] of POINTS)
  for (const how of ['fail', 'kill'])
    about('R02d', `${name}, ${how === 'fail' ? 'the rename fails' : 'the power goes'}`, () => {
      const t = inUse();
      let r = t.run('undo', faulty({ mv: nth(at, pattern, how) }));
      ok(
        !r.good && r.code !== 3 && t.has(NATIVE) && t.chosen() === NATIVE,
        `${name} (${how}): undo ends there, the native Home stays`,
        r.text
      );
      ok(how === 'kill' || /Run undo again/.test(r.text), 'and says how to go on', r.text);
      const now = t.all(),
        missing = [...t.start.keys()].filter(f => !now.has(f) && !KEPT.test(f));
      ok(
        !missing.some(f => /developer\/cleanyourtv\//.test(f)),
        'no program file of the service is missing at that moment',
        missing.join('\n')
      );
      ok(
        !missing.length || (how === 'kill' && missing.every(f => fs.existsSync(path.join(t.T, 'replaced/1', f.replace(DATA + '/', ''))))),
        'a folder is only ever missing when the power goes between its two renames',
        missing.join('\n')
      );
      r = t.run('undo');
      ok(
        r.code === 3 && same(t.start, t, KEPT).yes && t.chosen() === CALM && !t.has(NATIVE),
        'the next undo goes on to the end',
        r.text + same(t.start, t, KEPT).text
      );
      ok(
        !fs.existsSync(path.join(t.T, 'record/restart')) && !fs.existsSync(t.at('media/developer/.calm-trial')),
        'with nothing left to do'
      );
      const quiet = () => t.calls() + programs(t).replace(/.*sleep.*\n/g, ''),
        did = quiet(),
        end = t.all();
      r = t.run('undo');
      ok(r.code === 3 && quiet() === did && same(end, t).yes, 'one more undo does nothing', r.text);
    });
about('R02d', 'the start script', () => {
  const t = tv(candidate);
  const start = t.all();
  t.run('save');
  fs.renameSync(t.at('var/lib/webosbrew/init.d/10-cleanyourtv-home'), path.join(tmp, 'link-' + path.basename(t.R)));
  const r = undoAll(t);
  ok(r.good && same(start, t).yes, 'comes back as the link it was', r.text + same(start, t).text);
});

// ---- R02e: the service that answers after it must be the one that was put back
/** The running service of the trial: a process of the newer build. */
const serving = (t, pid = 4242) => {
  fs.writeFileSync(
    t.env.CALLS + '.service',
    `${pid}\n0\n{"version":"1.10.0","build":"${fs.readFileSync(path.join(t.D, 'BUILD'), 'utf8').trim()}"}\n`
  );
  return t;
};
const started = how => ({ CYTV_NO_START: '', CYTV_START: path.join(bin, 'start'), BEHAVES: how });
const starts = t => (programs(t).match(/\/start keep/g) || []).length;
for (const [how, name] of [
  ['ok', 'the right service answers at once'],
  ['late', 'it answers after a while'],
  ['hard', 'the old one ends only when it is killed'],
])
  about('R02e', name, () => {
    const t = serving(inUse());
    const r = t.run('undo', started(how));
    ok(
      r.code === 3 && !t.has(NATIVE) && starts(t) === 1 && /the service answers: 1\.10\.0/.test(steps(t)),
      `${name}: undo finishes with one start`,
      r.text
    );
    ok(how !== 'hard' || /pkill -9 -f .*helper\.js/.test(programs(t)), 'as the last means only');
    ok(!fs.existsSync(path.join(t.T, 'record/restart')), 'nothing is left to do');
  });
for (const [how, name] of [
  ['mute', 'it runs and does not answer'],
  ['none', 'it does not start'],
  ['other', 'a service of another build answers'],
])
  about('R02e', name, () => {
    const t = serving(inUse());
    let r = t.run('undo', started(how));
    ok(
      r.code === 1 && /does not answer as it should/.test(r.text) && t.has(NATIVE) && t.has(LIVE) && t.chosen() === NATIVE,
      `${name}: undo stops, the native Home stays`,
      r.text
    );
    ok(
      fs.existsSync(path.join(t.T, 'replaced/1/cleanyourtv/native.js')) && fs.existsSync(path.join(t.T, 'record/restart')),
      'what was replaced is kept, and that the service is still to be started'
    );
    ok((programs(t).match(/sleep/g) || []).length < 40, 'it does not wait for ever');
    r = t.run('undo', started(how));
    ok(
      r.code === 1 && t.has(NATIVE) && !fs.existsSync(path.join(t.T, 'replaced/2')),
      'the same again as long as it does not answer, without moving files again',
      r.text
    );
    r = t.run('undo', started('ok'));
    ok(how === 'none' ? r.code === 3 && !t.has(NATIVE) : true, 'once it answers, undo finishes', r.text);
  });
about('R02e', 'after a restart of the TV the service answers', () => {
  const t = serving(inUse());
  t.run('undo', started('mute'));
  fs.rmSync(t.env.CALLS + '.service');
  const r = t.run('undo', started('ok'));
  ok(r.code === 3 && !t.has(NATIVE) && t.chosen() === CALM, 'undo finishes', r.text);
});
about('R02e', 'the old service cannot be stopped', () => {
  const t = serving(inUse()),
    before = t.all(),
    r = t.run('undo', started('stays'));
  ok(r.code === 1 && /could not be stopped/.test(r.text) && same(before, t).yes, 'no file is replaced under it', r.text);
  ok(!starts(t), 'and no second one started');
});
about('R02e', 'the old process answers for the files of before', () => {
  // the files are back already, the process is still the newer one: its build gives it away
  const t = serving(inUse());
  t.run('undo', started('mute'));
  fs.rmSync(t.env.CALLS + '.service');
  fs.writeFileSync(t.env.CALLS + '.service', '4242\n0\n{"version":"1.10.0","build":"99b7fc553b61"}\n');
  const r = t.run('undo', started('ok'));
  ok(r.code === 1 && t.has(NATIVE), 'the same version number is not enough', r.text);
});

// The same with a service from before that knows its build (R07): what is put back is this project's present helper.js with a BUILD of its own.
const OWN = 'aaaaaaaaaaaa';
const knowing = t => {
  write(path.join(t.D, 'helper.js'), fs.readFileSync(new URL('../../helper/helper.js', import.meta.url), 'utf8'), 0o644);
  write(path.join(t.D, 'BUILD'), OWN + '\n', 0o644);
};
for (const [how, answer, fine, name] of [
  ['ok', null, true, 'the service that was put back says its own build'],
  ['late', null, true, 'the same after a while'],
  ['other', null, false, 'another build of the same version is refused'],
  ['stale', '{"version":"1.10.0"}', false, 'an earlier process that says no build is refused'],
  ['stale', '{"version":"1.10.0","build":"99b7fc553b61"}', false, 'so is the process of the trial that kept the port'],
  ['stale', `{"version":"1.9.0","build":"${OWN}"}`, false, 'the right build with another version is refused'],
  ['mute', null, false, 'no answer is refused'],
])
  about('R02e', 'with a build: ' + name, () => {
    const t = serving(inUse(CALM, knowing));
    if (answer) {
      // the files are in place, and something else is on the port
      t.run('undo', started('mute'));
      fs.writeFileSync(t.env.CALLS + '.service', `4242\n0\n${answer}\n`);
    }
    let r = t.run('undo', started(answer ? 'ok' : how));
    ok(
      fine
        ? r.code === 3 && !t.has(NATIVE) && steps(t).includes(`the service answers: 1.10.0 ${OWN}`)
        : r.code === 1 && /does not answer as it should/.test(r.text) && t.has(NATIVE) && t.chosen() === NATIVE,
      name,
      r.text + steps(t)
    );
    if (fine) return;
    ok(fs.existsSync(path.join(t.T, 'record/restart')), 'and it is noted that the service is still to be started');
    fs.rmSync(t.env.CALLS + '.service', { force: true });
    r = t.run('undo', started('ok'));
    ok(r.code === 3 && !t.has(NATIVE) && t.chosen() === CALM, 'after a restart of the TV undo finishes', r.text);
  });

// ---- R02: the power goes right after each step that cannot be taken back
const table = [];
const cuts = chosen => [
  ['the service is stopped', { pkill: nth(1, '*helper.js*', 'after') }],
  ['the last service file is in place', { mv: nth(1, '*replaced/1/applications/*', 'kill') }],
  ['the first app folder is in place', { mv: nth(1, '*.calm-trial/applications/*', 'after') }],
  ['the last app folder is in place', { mv: nth(1, '*.calm-trial/services/*', 'after') }],
  ['the service is started again', { start: nth(1, '*', 'after') }],
  // LG's Home is the one without a choice: there the choice is taken away, not written
  ['Home is chosen again', chosen ? { mv: nth(1, '*homechooser/home*', 'after') } : { rm: nth(1, '*homechooser/home', 'after') }],
  ['the native Home is closed', { 'luna-send': nth(1, '*closeByAppId*', 'after') }],
  ['the native Home is removed', { 'luna-send': nth(1, '*dev/remove*', 'after') }],
  ['Live TV is removed', { 'luna-send': nth(2, '*dev/remove*', 'after') }],
];
for (const [who, chosen] of [
  ['Classic', CALM],
  ['Luma', LUMA],
  ['LG’s Home', null],
])
  for (const [name, programs] of cuts(chosen))
    about('R02', `${name}, ${who} was chosen`, () => {
      const t = serving(inUse(chosen));
      const wrong = faulty(programs);
      const first = t.run('undo', {
        ...started('ok'),
        ...wrong,
        ...(programs.start ? { CYTV_START: path.join(wrong.CYTV_BIN.split(':')[0], 'start') } : {}),
      });
      const left = `${t.has(NATIVE) ? 'native Home there' : 'native Home gone'}, ${(t.chosen() || 'none').split('.').at(-1)} chosen, ${differ(t.start, t.all()).filter(f => !KEPT.test(f) && !f.includes(NATIVE) && !f.includes(LIVE) && !/homechooser/.test(f)).length} files not back`;
      ok(!first.good && first.code !== 3 && first.code !== 4, 'undo was cut off there', first.text);
      ok(!t.chosen() || t.has(t.chosen()), `after "${name}": the chosen Home is installed (${left})`);
      // the TV starts again: nothing runs but what the boot script starts
      fs.rmSync(t.env.CALLS + '.service', { force: true });
      if (!fs.existsSync(path.join(t.T, 'record/restart'))) serving(t);
      const r = t.run('undo', started('ok')),
        d = same(t.start, t, KEPT);
      ok(
        r.code === 3 && d.yes && t.chosen() === chosen && !t.has(NATIVE) && !t.has(LIVE),
        `the next undo finishes with ${who}`,
        r.text + d.text
      );
      const removed = asked(t, /remove|close/),
        moved = fs.readdirSync(path.join(t.T, 'replaced')).length,
        ran = starts(t),
        again = t.run('undo', started('ok'));
      ok(
        again.code === 3 &&
          asked(t, /remove|close/) === removed &&
          fs.readdirSync(path.join(t.T, 'replaced')).length === moved &&
          starts(t) === ran &&
          same(t.start, t, KEPT).yes,
        'one more changes nothing',
        again.text
      );
      table.push(`${who}: ${name} | ${left} | code ${r.code} | ${d.text ? d.text.split('\n').length : 0}`);
    });

// ---- R03a: every kind of file is told apart, and one changed field is enough
const inits = 'var/lib/webosbrew/init.d/';
const MARK = 'geheim-netz-77';
const D0 = 'media/developer/cleanyourtv/';
for (const [kind, file, named] of [
  ['app', `${DATA}/applications/com.cleanyourtv.manager/index.html`, 'applications/com.cleanyourtv.manager/index.html'],
  ['app', `${DATA}/services/com.cleanyourtv.manager.service/helper/live.js`, 'services/com.cleanyourtv.manager.service/helper/live.js'],
  ['package', `${DATA}/packages/${CALM}/packageinfo.json`, `packages/${CALM}/packageinfo.json`],
  ['service', D0 + 'live.js', 'cleanyourtv/live.js'],
  ['service', D0 + 'app/index.html', 'cleanyourtv/app/index.html'],
  ['boot', inits + 'homechooser', 'init.d/homechooser'],
  ['other', `${DATA}/applications/${LUMA}/appinfo.json`, `applications/${LUMA}/appinfo.json`],
  ['switch', D0 + 'DISABLE', 'cleanyourtv/DISABLE'],
  ['settings', D0 + 'config.json', null],
  ['settings', `${D0}vpn/${MARK}.conf`, null],
  ['settings', D0 + 'live/list.m3u', null],
  ['usage', D0 + 'usage.json', null],
  ['native', D0 + 'native/profile.json', null],
  ['runtime', D0 + 'compat.json', null],
])
  about('R03a', `${kind}: ${named || path.basename(file).replace(MARK, 'a private name')}`, () => {
    const t = tv(candidate),
      f = t.at(file);
    if (!fs.existsSync(f)) write(f, 'before', 0o600);
    t.run('save');
    ok(t.run('compare').code === 0, 'the same');
    const text = fs.readFileSync(f),
      mode = fs.statSync(f).mode & 0o777,
      meant = !['app', 'package', 'service', 'boot', 'other'].includes(kind);
    const says = (what, change) => {
      change();
      const r = t.run('compare');
      const line = named
        ? new RegExp(`^  ${what} ${kind} ${named.replace(/[.]/g, '\\.')}$`, 'm')
        : new RegExp(`^  ${kind}: 1 file differs$`, 'm');
      ok(
        line.test(r.text) && r.code === (meant ? 3 : 4) && (r.text.match(/^  /gm) || []).length === 1 && !r.text.includes(MARK),
        `${kind}: ${what}`,
        r.text
      );
    };
    says('changed', () => fs.writeFileSync(f, String(text).slice(1) + MARK));
    says('mode', () => {
      fs.writeFileSync(f, text);
      fs.chmodSync(f, mode ^ 0o011);
    });
    says('gone', () => fs.renameSync(f, path.join(tmp, 'gone-' + path.basename(t.R))));
    fs.writeFileSync(f, text);
    fs.chmodSync(f, mode);
    ok(t.run('compare').code === 0, 'the same again');
  });
about('R03a', 'links and new files', () => {
  const t = tv(candidate);
  t.run('save');
  const link = t.at(inits + '10-cleanyourtv-home'),
    to = fs.readlinkSync(link);
  fs.rmSync(link);
  fs.symlinkSync(to.replace('10-cleanyourtv-home', 'vpn.sh'), link);
  let r = t.run('compare');
  ok(r.code === 4 && /changed boot init\.d\/10-cleanyourtv-home/.test(r.text), 'another target of a link', r.text);
  fs.rmSync(link);
  fs.copyFileSync(to, link);
  r = t.run('compare');
  ok(r.code === 4 && /changed boot/.test(r.text), 'a file in place of a link');
  fs.rmSync(link);
  fs.symlinkSync(to, link);
  write(t.at(D0, 'more.js'), 'x');
  write(t.at(inits, '99-other'), 'x');
  r = t.run('compare');
  ok(
    r.code === 4 && /added service cleanyourtv\/more\.js/.test(r.text) && /added boot init\.d\/99-other/.test(r.text),
    'files that are new',
    r.text
  );
});
about('R03a', 'the chosen Home', () => {
  const t = tv(candidate);
  t.run('save');
  t.choose(LUMA);
  const r = t.run('compare');
  ok(r.code === 3 && r.text.includes(`the chosen Home is ${LUMA} now, it was ${CALM}`), 'both are named', r.text);
});

// ---- R03b: only the group that differs is put back
const things = t =>
  [
    asked(t, CHANGES),
    starts(t),
    (programs(t).match(/pkill/g) || []).length,
    fs.existsSync(path.join(t.T, 'replaced')) ? fs.readdirSync(path.join(t.T, 'replaced')).length : 0,
  ].join();
about('R03b', 'only another Home was chosen', () => {
  const t = serving(tv(candidate));
  t.run('save');
  t.choose(LUMA);
  const before = t.all(),
    r = t.run('undo', started('ok'));
  ok(r.code === 3 && t.chosen() === LUMA && same(before, t).yes, 'Luma stays chosen', r.text);
  ok(things(t) === '0,0,0,0', 'nothing is stopped, started, replaced or asked for', things(t));
});
for (const [name, file, stops] of [
  ['the manager app', `${DATA}/applications/com.cleanyourtv.manager/index.html`, 0],
  ['the service folder of the package', `${DATA}/services/com.cleanyourtv.manager.service/helper/live.js`, 0],
  ['a program of the service', D0 + 'live.js', 1],
  ['the launcher', D0 + 'app/index.html', 1],
])
  about('R03b', `${name} was changed, and Luma chosen`, () => {
    const t = serving(tv(candidate)),
      start = t.all();
    t.run('save');
    t.choose(LUMA);
    // everything there is, by its place on the disk: what is put back is a new file, what is left alone is the same one
    const disk = () => new Map([...t.all().keys()].map(f => [f, fs.lstatSync(t.at(f)).ino]));
    fs.appendFileSync(t.at(file), 'x');
    const before = disk(),
      r = undoAll(t, started('ok')),
      moved = differ(before, disk());
    ok(
      r.code === 3 && t.chosen() === LUMA && differ(start, t.all()).join() === 'var/lib/webosbrew/homechooser/home',
      'it is as before, and Luma stays',
      r.text + differ(start, t.all()).join('\n')
    );
    const group = stops ? [file] : [...before.keys()].filter(f => f.startsWith(file.split('/').slice(0, 7).join('/') + '/'));
    ok(moved.length && moved.every(f => group.includes(f)), `only its own group is touched (${moved.length} files)`, moved.join('\n'));
    ok(
      starts(t) === stops && (programs(t).match(/pkill .*helper/g) || []).length === stops,
      stops ? 'the service is started again once' : 'the service keeps running',
      programs(t)
    );
  });
for (const [name, file] of [
  ['Luma was updated', `${DATA}/applications/${LUMA}/appinfo.json`],
  ['another start script changed', inits + 'homechooser'],
])
  about('R03b', name, () => {
    const t = serving(tv(candidate));
    t.run('save');
    fs.appendFileSync(t.at(file), ' ');
    const before = t.all(),
      r = t.run('undo', started('ok'));
    ok(
      r.code === 4 && same(before, t).yes && things(t) === '0,0,0,0' && /1 file/.test(r.text),
      'is reported and left alone: it is not the trial’s',
      r.text
    );
  });

// ---- R03c: how it ends, and never "the same" on half an answer
for (const [name, programs] of [
  ['no checksums', { sha256sum: 'case "$1" in -c) exec $REAL "$@" ;; esac; exit 127' }],
  ['a checksum that fails for some files', { sha256sum: 'case "$1" in -c) exec $REAL "$@" ;; esac; $REAL "$@" | sed 3d; exit 1' }],
  ['checksums that leave out a file without saying so', { sha256sum: 'case "$1" in -c) exec $REAL "$@" ;; esac; $REAL "$@" | sed 3d' }],
  ['modes that cannot be read', { ls: 'exit 1' }],
  ['a find that stops half way', { find: '$REAL "$@" | head -5; exit 1' }],
  ['an awk that fails', { awk: 'exit 2' }],
  ['a sort that fails', { sort: 'exit 1' }],
  [
    'a sort that loses lines without saying so',
    { sort: 'case "$*" in *raw*) $REAL "$@" | grep -v live.js; true ;; *) exec $REAL "$@" ;; esac' },
  ],
  ['an xargs that does nothing', { xargs: 'exit 0' }],
])
  about('R03c', name, () => {
    const t = tv(candidate);
    t.run('save');
    // with something different, and (where the tool is wrong in every case) with nothing different: neither may be called the same
    for (const change of ['x', '']) {
      const f = path.join(t.D, 'live.js'),
        text = fs.readFileSync(f, 'utf8');
      if (!change && /loses/.test(name)) continue;
      fs.writeFileSync(f, text + change);
      const before = t.all(),
        wrong = faulty(programs),
        r = [t.run('compare', wrong), t.run('undo', wrong)];
      ok(
        r.every(x => x.code === 5 && /NOT VERIFIED/.test(x.text) && !/as (it was|they were) before/.test(x.text)) && same(before, t).yes,
        `${name}: not verified, nothing changed`,
        r.map(x => x.code + ' ' + x.text).join('')
      );
      fs.writeFileSync(f, text);
    }
  });
about('R03c', 'a tool that the TV does not have', () => {
  const t = tv(candidate);
  t.run('save');
  const f = path.join(t.T, 'trial.sh');
  write(f, fs.readFileSync(f, 'utf8').replace('for t in luna-send', 'for t in no-such-tool luna-send'));
  const r = t.run('compare');
  ok(r.code === 5 && /has no no-such-tool/.test(r.text), 'is named', r.text);
});
about('R03c', 'the four ways to end', () => {
  const t = tv(candidate);
  t.run('save');
  ok(t.run('compare').code === 0 && t.run('undo').code === 0, 'nothing changed: 0');
  fs.appendFileSync(path.join(t.D, 'config.json'), '\n');
  let r = t.run('undo');
  ok(
    r.code === 3 && t.run('compare').code === 3 && !/everything is as it was/.test(r.text) && /settings: 1 file differs/.test(r.text),
    'a setting changed: 3, and never the words for the exact match',
    r.text
  );
  fs.chmodSync(path.join(t.D, 'vpn.sh'), 0o700);
  ok(t.run('compare').code === 4, 'only a mode changed: 4');
  r = undoAll(t);
  ok(r.code === 3 && (fs.statSync(path.join(t.D, 'vpn.sh')).mode & 0o777) === 0o755, 'undo gives it back', r.text);
  fs.chmodSync(path.join(t.D, 'live.js'), 0);
  r = t.run('compare');
  fs.chmodSync(path.join(t.D, 'live.js'), 0o644);
  ok(r.code === 5, 'a file that cannot be read: 5', r.text);
});

// ---- R03: a mix of everything
about('R03', 'own settings, another Home and a damaged service at once', () => {
  const t = serving(tv(candidate)),
    start = t.all();
  t.run('save');
  t.run('add');
  const conf = JSON.parse(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'));
  conf.dock = ['made-up.other'];
  write(path.join(t.D, 'config.json'), JSON.stringify(conf));
  write(path.join(t.D, 'live', MARK + '.m3u'), '#EXTM3U\n');
  t.choose(LUMA);
  for (const f of ['helper.js', 'live.js', 'vpn.sh']) write(path.join(t.D, f), 'half written');
  fs.rmSync(path.join(t.D, 'app'), { recursive: true });
  const mine = [fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'), t.chosen()].join();
  const r = undoAll(t, started('ok')),
    kept = differ(start, t.all());
  ok(
    r.code === 3 && !/everything is as it was/.test(r.text) && !r.text.includes(MARK) && !r.text.includes('made-up.other'),
    'undo says that the programs are back and own changes are kept, without showing them',
    r.text
  );
  ok(
    kept.sort().join() === [D0 + 'config.json', D0 + `live/${MARK}.m3u`, 'var/lib/webosbrew/homechooser/home'].join(),
    'only the three things of the person are different from before',
    kept.join('\n')
  );
  ok(
    [fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'), t.chosen()].join() === mine && starts(t) === 1,
    'and they are as the person left them'
  );
  const guide = fs.readFileSync(new URL('../TRIAL.md', import.meta.url), 'utf8');
  for (const words of ['everything is as it was before', 'the programs are as they were before', 'NOT FINISHED', 'NOT VERIFIED'])
    ok(guide.includes(words), `the guide explains "${words}"`);
});

// ---- R04a: the map of Classic's data in BUILD.md leaves nothing out
const repo = new URL('../../', import.meta.url);
about('R04a', 'every setting and file has its place in the map', () => {
  const text = fs.readFileSync(new URL('native/BUILD.md', repo), 'utf8'),
    map = text.slice(text.indexOf('### What Classic keeps'), text.indexOf('`src/times.rs` writes')),
    helper = fs.readdirSync(new URL('helper/', repo)).filter(f => f.endsWith('.js')),
    code = helper.map(f => fs.readFileSync(new URL('helper/' + f, repo), 'utf8')).join('\n');
  const named = what => map.includes('`' + what + '`') || map.includes('/' + what + '`');
  const keys = new Set(/LAUNCHER_KEYS = \[([^\]]*)\]/.exec(code)[1].match(/\w+/g));
  for (const re of [/config\.get\(\)\.(\w+)/g, /\bc\.(\w+) = Object\.assign/g]) for (const m of code.matchAll(re)) keys.add(m[1]);
  for (const k of ['options', 'keys', 'theme', 'remap', 'presses', 'pinnedInputs', 'voice', 'vpn', 'notifyApi', 'picker']) keys.add(k);
  const lost = [...keys].filter(k => !named(k));
  ok(keys.size > 18 && !lost.length, `${keys.size} settings of config.json`, lost.join(' '));
  // every file and folder that paths.js puts in the service's folder, but for programs
  const paths = fs.readFileSync(new URL('helper/paths.js', repo), 'utf8'),
    files = [...paths.matchAll(/\bD \+ '\/([\w.-]+)'/g)].map(m => m[1]).filter(f => !['inputhook', 'app'].includes(f)),
    gone = files.filter(f => !named(f) && !named(f + '/'));
  ok(files.length > 10 && !gone.length, `${files.length} files of paths.js`, gone.join(' '));
});
about('R04a', 'what was absent is known', () => {
  const t = tv(candidate);
  fs.rmSync(path.join(t.D, 'usage.json'));
  fs.rmSync(path.join(t.D, 'live'), { recursive: true });
  t.run('save');
  const names = fs
    .readFileSync(path.join(t.T, 'before/state'), 'utf8')
    .trim()
    .split('\n')
    .map(l => l.split(' ').slice(3).join(' '));
  const there = [...t.all().keys()]
    .filter(f => /cleanyourtv\/|init\.d\/|homechooser\/home/.test(f) && !f.includes('/apps/'))
    .map(f => f.replace(/^media\/developer\/|^var\/lib\/webosbrew\//, ''));
  ok(
    there.every(f => names.includes(f)) && !names.some(f => /usage|live\//.test(f) && f.startsWith('cleanyourtv/')),
    'the list has all files there are, and not the absent ones',
    there.filter(f => !names.includes(f)).join('\n')
  );
  write(path.join(t.D, 'usage.json'), '{}');
  ok(/usage: 1 file differs/.test(t.run('compare').text), 'one that comes later is seen as new');
});

// ---- R04b: the preview of bringing back Classic's own settings
const codeOf = r => (/code for exactly this is (\w{8})/.exec(r.text) || [])[1];
const LINE = (g, ...n) => new RegExp(`^  ${g}: ${n[0]} replaced, ${n[1]} brought back, ${n[2]} removed, ${n[3]} the same$`, 'm');
/** What a person does with Classic after save: another dock and mode, a new playlist, a tunnel less, a phone, another Home. */
const later = t => {
  const conf = JSON.parse(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'));
  conf.dock = [MARK];
  conf.voice = { key: MARK };
  write(path.join(t.D, 'config.json'), JSON.stringify(conf), 0o600);
  fs.chmodSync(path.join(t.D, 'live/list.m3u'), 0o640);
  write(path.join(t.D, 'live', MARK + '.m3u'), 'http://' + MARK, 0o600);
  fs.rmSync(path.join(t.D, 'vpn/home.conf'));
  write(path.join(t.D, 'phone/devices.json'), MARK, 0o600);
  write(path.join(t.D, 'native/profile.json'), MARK, 0o600);
  write(path.join(t.D, 'usage.json'), '{"made-up.film":9}', 0o600);
  t.choose(LUMA);
};
about('R04b', 'numbers for each group, nothing changed, nothing shown', () => {
  const t = serving(tv(candidate));
  t.run('save');
  later(t);
  const before = t.all(),
    r = t.run('preview home settings live vpn phone');
  ok(
    r.good &&
      LINE('home', 1, 0, 0, 1).test(r.text) &&
      LINE('settings', 1, 0, 0, '\\d').test(r.text) &&
      LINE('live', 1, 0, 1, 0).test(r.text) &&
      LINE('vpn', 0, 1, 0, 0).test(r.text) &&
      LINE('phone', 0, 0, 1, 0).test(r.text),
    'every group with its numbers',
    r.text
  );
  ok(
    /not touched: voice themes usage, programs, other apps, and what the native Home keeps \(1 files\)/.test(r.text),
    'what stays is named',
    r.text
  );
  ok((r.text.match(/careful:/g) || []).length === 5, 'one warning for each group', r.text);
  ok(!r.text.includes(MARK) && !/list\.m3u|home\.conf|made-up/.test(r.text), 'no name, address or key is shown', r.text);
  ok(same(before, t).yes && things(t) === '0,0,0,0', 'nothing was changed, stopped or started', things(t));
});
about('R04b', 'the code fits one state only', () => {
  const t = tv(candidate);
  t.run('save');
  later(t);
  const code = codeOf(t.run('preview settings live'));
  ok(code && codeOf(t.run('preview settings live')) === code, 'the same twice');
  ok(codeOf(t.run('preview settings')) !== code, 'another one for other groups');
  fs.chmodSync(path.join(t.D, 'usage.json'), 0o640);
  fs.appendFileSync(path.join(t.D, 'usage.json'), ' ');
  ok(codeOf(t.run('preview settings live')) === code, 'a file of another group does not matter');
  fs.chmodSync(path.join(t.D, 'config.json'), 0o640);
  const mode = codeOf(t.run('preview settings live'));
  fs.appendFileSync(path.join(t.D, 'config.json'), ' ');
  const text = codeOf(t.run('preview settings live'));
  write(path.join(t.D, 'live/new'), 'x');
  ok(
    new Set([code, mode, text, codeOf(t.run('preview settings live'))]).size === 4,
    'a mode, a content and a new file each give another one'
  );
});
about('R04b', 'an outdated preview is refused', () => {
  const t = serving(tv(candidate));
  t.run('save');
  later(t);
  const code = codeOf(t.run('preview settings live'));
  fs.appendFileSync(path.join(t.D, 'live', MARK + '.m3u'), '#');
  const before = t.all();
  for (const ask of [
    `${code} settings live`,
    `${codeOf(t.run('preview settings'))} settings live`,
    '00000000 settings live',
    'settings live',
  ]) {
    const r = t.run('restore ' + ask, started('ok'));
    ok(
      r.code === 1 && /does not fit|needs the code/.test(r.text) && same(before, t).yes && things(t) === '0,0,0,0',
      'refused, nothing stopped or changed',
      r.text
    );
  }
});
about('R04b', 'when there is nothing to show', () => {
  const t = tv(candidate);
  ok(/no complete copy/.test(t.run('preview settings').text), 'without a copy');
  t.run('save');
  let r = t.run('preview ' + 'home settings live vpn voice phone themes usage');
  ok(r.good && /nothing to do/.test(r.text) && !codeOf(r), 'the same settings', r.text);
  ok(
    /which settings/.test(t.run('preview').text) && /not one of/.test(t.run('preview settings everything').text),
    'no group or an unknown one'
  );
  later(t);
  fs.appendFileSync(path.join(t.D, 'live.js'), 'x');
  r = t.run('preview settings');
  ok(r.code === 1 && /Run undo first/.test(r.text) && !codeOf(r), 'while the programs are other ones', r.text);
});
for (const [name, programs] of [
  ['checksums that fail', { sha256sum: 'case "$1" in -c) exec $REAL "$@" ;; esac; exit 1' }],
  ['an awk that fails', { awk: 'exit 2' }],
])
  about('R04b', name, () => {
    const t = tv(candidate);
    t.run('save');
    later(t);
    const r = t.run('preview settings', faulty(programs));
    ok(r.code === 5 && !codeOf(r), 'no plan is shown', r.text);
  });

// ---- R04c: bringing back the previewed groups, and taking it back
const EVERY = 'home settings live vpn voice phone themes usage';
const restore = (t, what, more = started('ok')) => t.run(`restore ${codeOf(t.run('preview ' + what))} ${what}`, more);
const DATA_ONLY = /cleanyourtv\/native\//;
/** A TV with a copy, then used by its person: {start: before, newer: after}. */
const used = () => {
  const t = serving(tv(candidate));
  t.start = t.all();
  t.run('save');
  later(t);
  t.newer = t.all();
  return t;
};
const noTrace = t => [...t.all().keys()].every(f => !/calm-new|\.calm-trial/.test(f)) && !fs.existsSync(path.join(t.T, '.work'));
about('R04c', 'every group, exactly', () => {
  const t = used(),
    r = restore(t, EVERY);
  ok(
    r.good && same(t.start, t, DATA_ONLY).yes,
    'contents, modes, links and missing files are as they were',
    r.text + same(t.start, t, DATA_ONLY).text
  );
  ok(fs.readFileSync(path.join(t.D, 'native/profile.json'), 'utf8') === MARK, 'the native Home keeps its own');
  ok(
    starts(t) === 1 && (programs(t).match(/pkill .*helper/g) || []).length === 1 && !asked(t, CHANGES),
    'the service was stopped and started once',
    programs(t)
  );
  ok(
    !r.text.includes(MARK) && (fs.statSync(path.join(t.T, 'settings/1')).mode & 0o77) === 0 && noTrace(t),
    'nothing private is shown, the copy is for root only, nothing is left lying around',
    r.text
  );
  ok(/nothing to do/.test(t.run('preview ' + EVERY).text) && t.run('compare').code === 3, 'and there is nothing left to do');
  const back = restore(t, '1');
  ok(
    back.good && same(t.newer, t).yes && starts(t) === 2,
    'taking it back gives every newer edit again',
    back.text + same(t.newer, t).text
  );
  const again = restore(t, '2');
  ok(again.good && same(t.start, t, DATA_ONLY).yes, 'and that can be taken back as well', again.text);
});
about('R04c', 'one group only', () => {
  const t = used(),
    r = restore(t, 'live');
  const d = differ(t.newer, t.all());
  ok(r.good && d.length === 2 && d.every(f => f.startsWith(D0 + 'live/')), 'only its files are touched', r.text + d.join('\n'));
  ok(t.chosen() === LUMA && starts(t) === 1, 'Luma stays chosen');
});
for (const [name, programs] of [
  ['cannot be written', { cp: nth(2, '*settings/new/files*') }],
  [
    'is not the same',
    { cp: '$REAL "$@"; for last; do :; done; case "$last" in *settings/new/files*config.json) echo x >> "$last" ;; esac' },
  ],
  ['cannot be finished', { mv: nth(1, '*settings/new*settings/1') }],
])
  about('R04c', 'the copy of the present settings ' + name, () => {
    const t = used(),
      r = restore(t, EVERY, { ...started('ok'), ...faulty(programs) });
    ok(
      r.code === 1 && /No setting was changed/.test(r.text) && same(t.newer, t).yes,
      'nothing was changed',
      r.text + same(t.newer, t).text
    );
    ok(starts(t) === 1 && !fs.readdirSync(path.join(t.T, 'settings')).length, 'the service runs again, and no half copy is left');
  });
for (const [name, spoil, text] of [
  ['no room', () => faulty({ df: 'echo "F 1 1 1 1% /"; echo "/dev/a 100 50 1000 1% /"' }), /not enough room/],
  [
    'the Home of then is gone',
    t => fs.renameSync(path.join(t.apps, CALM), path.join(tmp, 'calm' + path.basename(t.R))) || {},
    /Run undo first|not installed any more/,
  ],
  ['before/ cannot be unpacked', () => faulty({ tar: 'case "$*" in *x*boot.tgz*) exit 1 ;; esac; exec $REAL "$@"' }), /cannot be unpacked/],
])
  about('R04c', name, () => {
    const t = used(),
      code = codeOf(t.run('preview ' + EVERY)),
      wrong = spoil(t),
      before = t.all(),
      r = t.run(`restore ${code} ${EVERY}`, { ...started('ok'), ...wrong });
    ok(r.code === 1 && text.test(r.text) && same(before, t).yes && things(t) === '0,0,0,0', 'stops before anything happens', r.text);
  });
about('R04c', 'a service that cannot be stopped', () => {
  const t = used(),
    r = restore(t, EVERY, started('stays'));
  ok(r.code === 1 && /could not be stopped/.test(r.text) && same(t.newer, t).yes, 'no setting was changed', r.text);
});
about('R04c', 'the service writes a last time when it is stopped', () => {
  const t = used(),
    r = restore(t, EVERY, {
      ...started('ok'),
      ...faulty({ pkill: `case "$*" in *helper.js*) echo ' ' >> "${t.D}/usage.json" ;; esac\nexec $REAL "$@"` }),
    });
  ok(
    r.code === 1 && /while it was stopped/.test(r.text) && starts(t) === 1 && differ(t.newer, t.all()).join() === D0 + 'usage.json',
    'the plan does not fit any more, nothing is put back',
    r.text
  );
});
for (const how of ['fail', 'kill'])
  for (const at of [1, 4])
    about('R04c', `${how === 'fail' ? 'an error' : 'the power goes'} at change ${at}`, () => {
      const t = used(),
        r = restore(t, EVERY, {
          ...started('ok'),
          ...faulty({ mv: nth(at, '*.calm-new.* | *settings/1/aside/*', how) }),
        });
      if (how === 'fail')
        ok(
          r.code === 1 && /only a part was put back/.test(r.text) && /preview 1/.test(r.text) && starts(t) === 1,
          'it says so and how to go on, the service runs',
          r.text
        );
      ok(at === 1 || !same(t.newer, t, /calm-new/).yes, 'something is half done');
      ok(t.all().has(D0 + 'config.json') && t.has(t.chosen()), 'there are settings and a Home at every moment');
      if (how === 'kill')
        ok(/left the service stopped/.test(t.run('preview ' + EVERY).text), 'the preview says that the service is stopped');
      const forward = restore(t, EVERY);
      ok(
        forward.good && same(t.start, t, DATA_ONLY).yes && noTrace(t),
        'going on finishes it',
        forward.text + same(t.start, t, DATA_ONLY).text
      );
      const back = restore(t, '1');
      ok(back.good && same(t.newer, t).yes, 'and the first copy still gives all newer edits', back.text + same(t.newer, t).text);
    });
about('R04c', 'the service does not come back', () => {
  const t = used(),
    r = restore(t, EVERY, started('mute'));
  ok(
    r.code === 1 && /does not answer/.test(r.text) && same(t.start, t, DATA_ONLY).yes && fs.existsSync(path.join(t.T, 'settings/1/list')),
    'it is said, and the copy of the newer edits is there',
    r.text
  );
  ok(/before is in settings\/1\b/.test(r.text) && /preview 1\b/.test(r.text), 'it still says where the settings from before are', r.text);
  fs.rmSync(t.env.CALLS + '.service', { force: true });
  ok(t.run('undo', started('ok')).code === 3 && !fs.existsSync(path.join(t.T, 'record/restart')), 'undo starts it later');
});
about('R04c', 'a damaged copy of newer edits', () => {
  const t = used();
  restore(t, EVERY);
  fs.appendFileSync(path.join(t.T, 'settings/1/files/cleanyourtv/config.json'), ' ');
  const r = t.run('preview 1');
  ok(r.code === 1 && /not as it was written/.test(r.text) && !codeOf(r), 'is not used', r.text);
});

// ---- R04: undo, exact restore and its reversal, each looked at in three ways that share no code
const inventories = t => {
  // 1: by this program   2: by the TV's kind of tools   3: by packing everything and reading the archive's own list
  const list = sh('sh', [
      '-c',
      `cd "${t.R}" && find . -path ./media/developer/calm-trial -prune -o -type f -print | LC_ALL=C sort | while read -r f; do echo "$(ls -ld "$f" | cut -c1-10) $(cksum < "$f") $f"; done; find . -path ./media/developer/calm-trial -prune -o -type l -print | LC_ALL=C sort | while read -r f; do echo "$(readlink "$f") $f"; done`,
    ]).stdout,
    packed = sh('sh', [
      '-c',
      `cd "${t.R}" && tar cf - --exclude ./media/developer/calm-trial . | tar tvf - | grep -v '^d' | awk '{ print $1, $5, $9, $10, $11 }' | LC_ALL=C sort`,
    ]).stdout;
  return [
    [...t.all()]
      .map(x => x.join(' '))
      .sort()
      .join('\n'),
    list,
    packed,
  ];
};
/** What Classic of then makes of these settings, by its own code: its dock, its options, and the command of each button. */
const behaves = t =>
  sh(
    process.execPath,
    [
      '-e',
      `
    const D = process.env.CYTV_DIR, c = require(D + '/config.js').main(), h = require(D + '/inputhook.js'), g = c.get();
    const other = { 116: { action: 'exec', command: 'sh /somebody/else.sh' } };
    console.log(JSON.stringify([g.dock, g.tiles, c.options(), c.keys(), h.binds(other, c.options().inputKey, String(c.keys().input || '241'), '', String(c.keys().guide || ''), g.remap)]));
  `,
    ],
    { env: { ...process.env, CYTV_DIR: t.D, CYTV_SERVICE_DIR: t.at(DATA, 'services/com.cleanyourtv.manager.service') } }
  ).stdout;
about('R04', 'undo, restore and back again, after the whole trial', () => {
  const t = serving(tv(candidate));
  const conf = JSON.parse(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'));
  Object.assign(conf, {
    tiles: { 'made-up.film': { label: 'Films' } },
    keys: { input: '241', guide: '362', learned: true },
    remap: { 398: 'made-up.film' },
  });
  write(path.join(t.D, 'config.json'), JSON.stringify(conf, null, 1), 0o640);
  const first = inventories(t),
    acts = behaves(t);
  t.run('save');
  ok(t.run('add').good && t.run('service').good, 'the trial runs');
  later(t);
  const now = JSON.parse(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'));
  now.remap = { 399: 'made-up.music' };
  write(path.join(t.D, 'config.json'), JSON.stringify(now), 0o600);
  t.choose(NATIVE);
  const mine = fs.readFileSync(path.join(t.D, 'config.json'), 'utf8');

  const undo = t.run('undo', started('ok')),
    after = inventories(t);
  ok(
    undo.code === 3 && t.chosen() === CALM && fs.readFileSync(path.join(t.D, 'config.json'), 'utf8') === mine,
    'undo: programs and Home as before, the newer settings stay',
    undo.text
  );
  ok(after.every((x, i) => x !== first[i]) && behaves(t) !== acts, 'all three lists and Classic itself see the newer settings');

  const exact = restore(t, EVERY),
    left = inventories(t);
  // more than at first: only the native Home's own data, and the service's own notes and spare copy from its update
  const native = /cleanyourtv\/(native\/|backup\/service-prev\.tgz)/;
  const without = x =>
    x
      .split('\n')
      .filter(l => !native.test(l))
      .join('\n');
  left.forEach((x, i) =>
    ok(
      without(x) === first[i],
      `restore: list ${i + 1} is the same as before the trial`,
      differ(
        new Map(first[i].split('\n').map(l => [l, 1])),
        new Map(
          without(x)
            .split('\n')
            .map(l => [l, 1])
        )
      )
        .slice(0, 8)
        .join('\n') + exact.text
    )
  );
  ok(behaves(t) === acts, 'Classic’s own code reads the same dock, names, options and buttons', behaves(t) + acts);
  ok(
    [CALM, LUMA].every(t.has) && !t.has(NATIVE) && !t.has(LIVE) && t.chosen() === CALM,
    'Classic and Luma are installed, the two new apps are not'
  );

  const back = restore(t, '1'),
    again = inventories(t);
  again.forEach((x, i) => ok(x === after[i], `taking it back: list ${i + 1} is the same as after undo`, back.text));
  ok(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8') === mine, 'the newer settings byte for byte');
});
about('R04', 'LG’s own Home was the one before', () => {
  const t = serving(tv(candidate, null)),
    first = inventories(t);
  t.run('save');
  t.run('add');
  t.choose(NATIVE);
  t.run('undo', started('ok'));
  ok(t.chosen() === null, 'undo leaves no choice behind');
  t.choose(LUMA);
  const r = restore(t, 'home');
  ok(r.good && t.chosen() === null && inventories(t).every((x, i) => x === first[i]), 'and so does the restore', r.text);
  ok(restore(t, '1').good && t.chosen() === LUMA, 'taking it back chooses Luma again');
});
about('R04', 'the guide says what is outside', () => {
  const guide = fs.readFileSync(new URL('../TRIAL.md', import.meta.url), 'utf8');
  for (const words of ['trial.sh preview settings', 'trial.sh restore CODE', 'keybinds.json', 'Not covered'])
    ok(guide.includes(words), `"${words}"`);
});

// ---- R45: a trial belongs to its folder, its build and its copy, and undoes only what it did itself
const helper = t => path.join(t.D, 'helper.js');
const edit = t => fs.appendFileSync(helper(t), '\n// changed by somebody else\n');
const edited = t => fs.readFileSync(helper(t), 'utf8').endsWith('\n// changed by somebody else\n');
const codeIn = r => (/trial\.sh undo ([0-9a-f]{8})/.exec(r.text) || [])[1];
/** These steps refuse, and not a file of the TV or of the trial changes. */
const refuses = (t, list, why, name) => {
  const before = t.all(),
    installs = asked(t, CHANGES),
    kept = trialFiles(t);
  for (const step of list) {
    const r = t.run(step);
    ok(
      r.code === 1 && why.test(r.text) && same(before, t).yes && asked(t, CHANGES) === installs && trialFiles(t) === kept,
      `${name}: ${step} refuses and changes nothing`,
      `${r.code} ${r.text}${same(before, t).text}`
    );
  }
};
const trialFiles = t =>
  sh('sh', ['-c', 'cd "$0" && find . -type f ! -path "./.work/*" | LC_ALL=C sort | while read -r f; do shasum -a 256 "$f"; done', t.T])
    .stdout;

about('R45a', 'the copy of a trial that has ended is not used for the next one', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  ok(t.run('undo').good && fs.existsSync(path.join(t.T, 'ended')), 'the first trial ends');
  edit(t);
  t.choose(LUMA);
  refuses(t, ['save', 'add', 'service'], /this trial has ended[^]*new folder/, 'after a change of the service');
  let r = t.run('undo');
  ok(r.code === 4 && edited(t) && t.chosen() === LUMA && /helper\.js/.test(r.text), 'undo leaves the newer service and names it', r.text);
  // a trial of its own, with the same candidate
  const now = t.all(),
    first = trialFiles(t),
    two = t.folder('calm-trial-2', candidate);
  ok(two.run('save').good && two.run('add').good, 'a new folder begins with what is there now');
  r = two.run('undo');
  ok(r.good && same(now, t).yes && edited(t) && t.chosen() === LUMA, 'and its undo comes back to exactly that', r.text + same(now, t).text);
  ok(trialFiles(t) === first && t.run('compare').code === 4, 'the first folder, its copy and its script stay as they were');
});
about('R45a', 'a trial that is under way goes on from its own copy', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  const copy = () =>
    trialFiles(t)
      .split('\n')
      .filter(l => /before\//.test(l))
      .join();
  const first = copy();
  ok(
    t.run('save').good && t.run('add').good && t.run('save').good && t.run('add').good && copy() === first,
    'save and add again: the same copy'
  );
  ok(t.run('undo').good && same(start, t).yes, 'undo ends it');
});
about('R45a', 'a candidate that was not copied whole', () => {
  for (const [name, spoil] of [
    ['without COMMIT', t => fs.rmSync(path.join(t.T, 'COMMIT'))],
    [
      'with half a package',
      t =>
        fs.truncateSync(
          path.join(
            t.T,
            fs.readdirSync(t.T).find(n => n.startsWith(LIVE))
          ),
          4000
        ),
    ],
    [
      'without a package',
      t =>
        fs.rmSync(
          path.join(
            t.T,
            fs.readdirSync(t.T).find(n => n.startsWith(LIVE))
          )
        ),
    ],
    ['without its checksums', t => fs.rmSync(path.join(t.T, 'SHA256SUMS'))],
    ['with a changed list of files', t => fs.appendFileSync(path.join(t.T, 'FILES'), 'x')],
  ]) {
    const t = tv(candidate);
    spoil(t);
    refuses(t, ['save'], /not copied whole|do not match SHA256SUMS/, name);
  }
});
about('R45c', 'the script and packages of another build', () => {
  const t = tv(candidate),
    start = t.all(),
    script = fs.readFileSync(path.join(t.T, 'COMMIT'));
  t.run('save');
  t.run('add');
  write(path.join(t.T, 'COMMIT'), '0123456789ab\n');
  refuses(
    t,
    ['save', 'add', 'service', 'undo', 'compare'],
    /belongs to a trial of build [0-9a-f]{12}[^]*new folder/,
    'copied over a trial'
  );
  const r = t.run('look');
  ok(r.good && /this trial: build 0123456789ab .*another build/.test(r.text), 'look says so', r.text);
  write(path.join(t.T, 'COMMIT'), script);
  ok(t.run('undo').good && same(start, t).yes, 'its own one still ends the trial');
});
about('R45c', 'one trial at a time', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add');
  const two = t.folder('calm-trial-2', candidate);
  refuses(two, ['save'], /the trial in .*calm-trial \(build [0-9a-f]{12}\) has not ended[^]*calm-trial\/trial\.sh undo/, 'a second one');
  let r = two.run('look');
  ok(
    r.good && /another trial: build [0-9a-f]{12} in .*calm-trial, not ended: sh .*calm-trial\/trial\.sh undo/.test(r.text),
    'look names the open one and its way back',
    r.text
  );
  ok(/this trial: build [0-9a-f]{12} in .*calm-trial-2, not begun/.test(r.text), 'and itself', r.text);
  ok(t.run('undo').good && same(start, t).yes, 'the first one ends with its own script');
  r = two.run('look');
  ok(/another trial: .*calm-trial, ended/.test(r.text) && two.run('save').good, 'then the second one can begin', r.text);
});
about('R45c', 'a folder from before trials had an end', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add');
  fs.rmSync(path.join(t.T, 'before/commit')); // as earlier scripts made it
  refuses(t, ['save', 'add', 'service', 'undo'], /made by an earlier trial\.sh/, 'with this script');
  ok(
    /another build, this script cannot use it/.test(t.run('look').text) && t.run('home').good,
    'look says so, and home works all the same'
  );
  ok(
    same(start, t)
      .text.split('\n')
      .every(f => NEW.test(f)),
    'nothing but the two apps is different'
  );
});
about('R45c', 'the copy command of the guide', () => {
  const guide = fs.readFileSync(new URL('../TRIAL.md', import.meta.url), 'utf8'),
    // what the TV is given, with the folder of the made-up one
    far = /\| ssh root@\$TV "(mkdir [^"]*)"/.exec(guide)[1].replace('sha256sum', 'shasum -a 256'),
    t = tv(candidate),
    pack = path.join(t.R, 'candidate.tar'),
    copy = (name, file = pack) =>
      sh('sh', ['-c', `{ ${far}; } < "${file}"`], { env: { ...t.env, TRIAL: t.at('media/developer', name) }, may: true });
  // the packages last, so that a copy that breaks off has the script
  sh('tar', ['-cf', pack, '-C', candidate, ...fs.readdirSync(candidate).sort((a, b) => a.endsWith('.ipk') - b.endsWith('.ipk'))]);
  const at = { ...t, T: t.at('media/developer/calm-trial-1') };
  const first = copy('calm-trial-1'),
    steps = ['save', 'add'].map(step => at.run(step));
  ok(
    first.status === 0 && (fs.statSync(at.T).mode & 0o777) === 0o700 && steps.every(x => x.good),
    'a new folder is copied whole, and the trial begins',
    first.stdout + first.stderr + steps.map(x => x.text).join('')
  );
  const was = trialFiles(at);
  ok(copy('calm-trial-1').status !== 0 && trialFiles(at) === was, 'the same command again writes nothing over the trial');
  ok(at.run('undo').good, 'which still ends as it should');
  fs.truncateSync(pack, fs.statSync(pack).size - 200000);
  ok(copy('calm-trial-2').status !== 0, 'a copy that breaks off says so');
  refuses({ ...t, T: t.at('media/developer/calm-trial-2') }, ['save'], /not copied whole|do not match SHA256SUMS/, 'and cannot be used');
  ok(
    !/trial\.sh [a-z]+[^"`]*'/.test(guide.replace(/```[^]*?```/g, '')) && !/calm-trial\/trial\.sh/.test(guide),
    'every step of the guide names the folder of this trial'
  );
});
about('R45b', 'the service was changed between save and add', () => {
  const t = tv(candidate);
  t.run('save');
  edit(t);
  const now = t.all();
  refuses(
    t,
    ['add', 'service', 'save'],
    /changed service cleanyourtv\/helper\.js[^]*not by this trial/,
    'the copy is not of what is there'
  );
  for (const time of ['', ' again']) {
    const r = t.run('undo');
    ok(r.code === 4 && same(now, t).yes && /NOT FINISHED/.test(r.text), `undo${time} leaves the change and says so`, r.text);
  }
});
for (const [name, change] of [
  ['the service', edit],
  ['the service, by another build of the same version', t => (edit(t), write(path.join(t.D, 'BUILD'), 'bbbbbbbbbbbb\n', 0o644))],
])
  about('R45b', name + ' was changed after add', () => {
    const t = tv(candidate),
      start = t.all();
    t.run('save');
    t.run('add');
    change(t);
    t.choose(NATIVE);
    const now = new Map([...t.all()].filter(([f]) => !NEW.test(f)));
    let r = t.run('undo'),
      left = differ(now, t.all()).join();
    ok(
      r.code === 4 && edited(t) && left === 'var/lib/webosbrew/homechooser/home',
      'undo ends the trial and leaves the change',
      r.text + left
    );
    ok(t.chosen() === CALM && !t.has(NATIVE) && !t.has(LIVE), 'Home is Classic again, both apps are gone');
    const code = codeIn(r);
    r = t.run('undo');
    ok(r.code === 4 && edited(t) && codeIn(r) === code, 'the same a second time', r.text);
    ok(t.run('undo 00000000').code === 1 && edited(t), 'a wrong code does nothing');
    fs.appendFileSync(helper(t), '// and again\n');
    ok(t.run('undo ' + code).code === 1, 'nor does the right one after another change');
    r = t.run('undo ' + codeIn(t.run('undo')));
    ok(r.good && same(start, t).yes, 'only with the present code all of it is as it was at save', r.text + same(start, t).text);
    const kept = fs.readdirSync(path.join(t.T, 'replaced')).map(n => path.join(t.T, 'replaced', n, 'cleanyourtv/helper.js'));
    ok(
      kept.some(f => fs.existsSync(f) && /and again/.test(fs.readFileSync(f, 'utf8'))),
      'and the change is kept beside it'
    );
  });
about('R45b', 'the service of the trial was changed by somebody else', () => {
  const t = inUse();
  edit(t);
  const now = new Map([...t.all()].filter(([f]) => !NEW.test(f)));
  let r = t.run('undo');
  ok(
    r.code === 4 && differ(now, t.all()).join() === 'var/lib/webosbrew/homechooser/home' && t.chosen() === CALM && !t.has(NATIVE),
    'no half of it is put back: the whole service stays, Home is Classic',
    r.text + differ(now, t.all()).join('\n')
  );
  ok(!fs.existsSync(path.join(t.T, 'ended')), 'the trial has not ended');
  r = t.run('undo ' + codeIn(r));
  ok(r.code === 3 && same(t.start, t, KEPT).yes && fs.existsSync(path.join(t.T, 'ended')), 'with the code it is as before', r.text);
});
about('R45b', 'a setting changed on purpose', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  const f = path.join(t.D, 'config.json'),
    conf = { ...JSON.parse(fs.readFileSync(f, 'utf8')), dock: ['made-up.new'] };
  write(f, JSON.stringify(conf));
  ok(t.run('add').good, 'does not stop the trial');
  const r = t.run('undo');
  ok(
    r.code === 3 && JSON.parse(fs.readFileSync(f, 'utf8')).dock.join() === 'made-up.new' && t.run('undo').code === 3,
    'and stays, twice',
    r.text
  );
});
for (const [name, chosen] of [
  ['Classic', CALM],
  ['Luma', LUMA],
  ['LG’s Home', null],
])
  about('R45', `two trials one after the other, from ${name}`, () => {
    const t = tv(candidate, chosen),
      start = t.all();
    const whole = (x, was, round) => {
      ok(x.run('save').good && x.run('add').good && x.run('service').good, `${round}: save, add and service`);
      t.choose(NATIVE);
      const r = x.run('undo');
      ok(
        r.code === 3 && same(was, t, KEPT).yes && t.chosen() === chosen && !t.has(NATIVE) && !t.has(LIVE),
        `${round}: every program and the chosen Home are those of before`,
        r.text + same(was, t, KEPT).text
      );
      ok(
        record(x, NATIVE) === 'removed' && record(x, LIVE) === 'removed' && record(x, 'service') === 'back',
        `${round}: all it did is taken back`
      );
    };
    whole(t, start, 'the first');
    // what somebody does in between: another service file, another setting
    edit(t);
    const f = path.join(t.D, 'config.json'),
      conf = { ...JSON.parse(fs.readFileSync(f, 'utf8')), dock: ['made-up.between'] };
    write(f, JSON.stringify(conf), 0o600);
    const between = t.all(),
      first = trialFiles(t);
    whole(t.folder('calm-trial-2', candidate), between, 'the second');
    ok(edited(t) && JSON.parse(fs.readFileSync(f, 'utf8')).dock.join() === 'made-up.between', 'what was changed in between is still there');
    ok(trialFiles(t) === first, 'and the folder of the first trial is untouched');
  });

// ---- R46: an update that was cut off is something to recover from, before anything else
const noteOf = t => path.join(t.D, 'backup/unfinished');
const archive = t => path.join(t.D, 'backup/service-prev.tgz');
for (const [name, put] of [
  ['with nothing in it', t => write(noteOf(t), '')],
  ['of the launcher', t => write(noteOf(t), 'launcher\nwas 0123\n')],
  ['of the undo of a trial', t => write(noteOf(t), 'trial\n')],
  ['that leads nowhere', t => fs.symlinkSync('/nowhere', noteOf(t))],
  ['that cannot be read', t => (write(noteOf(t), ''), fs.chmodSync(noteOf(t), 0))],
  ['with a damaged archive', t => (write(noteOf(t), ''), write(archive(t), 'not an archive'))],
])
  about('R46b', 'an update was cut off before the trial, a note ' + name, () => {
    const t = tv(candidate);
    t.run('save'); // a copy from before the update
    const early = path.join(t.R, 'early');
    fs.renameSync(path.join(t.T, 'before'), early);
    put(t);
    const list = () => sh('sh', ['-c', 'cd "$0" && ls -lnR backup', t.D]).stdout,
      was = list();
    const look = t.run('look');
    ok(look.good && /NOT NOW: (an update or setup|the undo of a trial) was cut off/.test(look.text), 'look says so', look.text);
    const refused = step => {
      const r = t.run(step);
      // undo compares every file first, and one that cannot be read is said as that
      const said =
        step === 'undo' && /cannot be read/.test(name)
          ? r.code === 5 && /NOT VERIFIED/.test(r.text)
          : r.code === 1 && /cut off/.test(r.text);
      ok(said && list() === was && !asked(t, CHANGES), `${step} refuses`, r.text);
    };
    refused('save');
    ok(!fs.existsSync(path.join(t.T, 'before')), 'there is no copy of such a moment');
    fs.renameSync(early, path.join(t.T, 'before'));
    ['save', 'add', 'service', 'undo'].forEach(refused);
  });
about('R46b', 'an update is running', () => {
  const t = tv(candidate),
    lock = t.at('tmp/cytv-setup.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.symlinkSync(String(process.pid), lock);
  ok(/NOT NOW: a setup or update is running/.test(t.run('look').text), 'look says so');
  refuses(t, ['save'], /a setup or update is running/, 'meanwhile');
  fs.rmSync(lock);
  t.run('save');
  fs.symlinkSync(String(process.pid), lock);
  refuses(t, ['save', 'add', 'service', 'undo'], /a setup or update is running/, 'with a copy');
  fs.rmSync(lock);
  const gone = sh('sh', ['-c', 'echo $$']).stdout.trim();
  fs.symlinkSync(gone, lock);
  ok(t.run('add').good && t.run('undo').good, 'the note of one that ended long ago stops nobody');
});
about('R46b', 'a later update was cut off during a trial', () => {
  const t = inUse(),
    prev = digest(archive(t));
  write(noteOf(t), 'launcher\nwas 0123\n');
  const before = t.all();
  let r;
  for (const time of ['', ' again']) {
    r = t.run('undo');
    ok(r.code === 1 && /Restart the TV/.test(r.text) && same(before, t).yes, `undo${time} stops, and says what to do`, r.text);
  }
  ok(t.run('compare').code === 4 && /cut off/.test(t.run('compare').text), 'compare does not call it well');
  ok(t.run('home').good && t.chosen() === CALM, 'home still brings the Home of before');
  t.choose(NATIVE);
  r = t.run('undo ' + codeIn(r));
  ok(r.code === 3 && same(t.start, t, KEPT).yes && !fs.existsSync(noteOf(t)), 'with its code undo recovers from the copy', r.text);
  ok(digest(archive(t)) === prev, 'the archive of the update is not touched');
  ok(t.run('undo').code === 3, 'and again');
});
/** Which programs of the service are in place: those of before, those of the trial, or neither. */
const SERVICE = /developer\/cleanyourtv\/((app|inputhook|licenses)\/|[^/]+\.(js|sh)$|1\d-|BUILD$)/;
const which = (t, before, after) => {
  const is = list => !differ(list, t.all()).filter(f => SERVICE.test(f)).length;
  return is(before) ? 'before' : is(after) ? 'after' : 'mixed';
};
const pair = new Map();
const newer = () => {
  if (!pair.size) {
    const t = tv(candidate);
    t.run('save');
    t.run('service');
    for (const [f, x] of t.all()) pair.set(f, x);
  }
  return pair;
};
const boots = (t, before, name) => {
  const b = t.boot(),
    is = which(t, before, newer());
  ok(
    b.started === '' ? b.code === 1 && fs.existsSync(noteOf(t)) : b.started === 'helper,watchdog' && is !== 'mixed',
    `${name}: a start of the TV runs one whole service or none (${b.started || 'none'}, ${is})`,
    b.log + is
  );
  return b;
};
/** Undo to its end, twice, and then two starts of the TV. */
const recovers = (t, start, chosen) => {
  const had = fs.existsSync(archive(t)) && digest(archive(t));
  for (const time of ['', ' again']) {
    const r = t.run('undo');
    ok(
      (r.code === 3 || r.code === 0) && same(start, t, KEPT).yes && !fs.existsSync(noteOf(t)) && t.chosen() === chosen,
      `undo${time}: the service and launcher of before, and nothing is half done`,
      r.text + same(start, t, KEPT).text
    );
  }
  ok(!had || digest(archive(t)) === had, 'the archive of the update stays');
  for (const time of ['first', 'second']) {
    const b = t.boot();
    ok(
      b.code === 0 && b.started === 'helper,watchdog' && same(start, t, KEPT).yes,
      `the ${time} start after it runs exactly that`,
      b.log + b.started
    );
  }
};
const EDGES = [
  ['the package is installed', () => faulty({ 'luna-send': nth(1, '*com.cleanyourtv.manager*', 'after') })],
  ['the earlier files are kept', () => cutUpdate('mv', 1, '*previous.tgz*', 'after')],
  ['before the first file', () => cutUpdate('mv', 1, '*/files.new/*')],
  ['after the start script', () => cutUpdate('mv', 1, '*/files.new/*', 'after')],
  ['among the files', () => cutUpdate('mv', 40, '*/files.new/*', 'after')],
  ['before the service itself', () => cutUpdate('mv', 1, '*/files.new/helper.js *')],
  ['after the service itself', () => cutUpdate('mv', 1, '*/files.new/helper.js *', 'after')],
  ['after its build', () => cutUpdate('mv', 1, '*/cleanyourtv/BUILD', 'after')],
  ['the launcher is noted', () => cutUpdate('mv', 1, '*unfinished.new*', 'after')],
  ['the launcher is set aside', () => cutUpdate('mv', 1, '*/cleanyourtv/app.prev', 'after')],
  ['the new launcher is there', () => cutUpdate('mv', 1, '*app.new */cleanyourtv/app', 'after')],
  ['before the note goes', () => cutUpdate('rm', 1, '*backup/unfinished')],
  ['after the note went', () => cutUpdate('rm', 1, '*backup/unfinished', 'after')],
  ['the trial writes down that it is done', () => faulty({ mv: nth(1, '*record/service.files', 'kill') })],
];
for (const [name, wrong] of EDGES)
  for (const between of [false, true])
    about('R46c', `the power goes in the service step: ${name}${between ? ', and the TV starts before undo' : ''}`, () => {
      const t = tv(candidate),
        start = t.all();
      t.run('save');
      t.run('add');
      const r = t.run('service', wrong());
      ok(r.code === null && record(t, 'service') === 'begun', name, `${r.code} ${r.text}`);
      t.choose(NATIVE);
      if (between) for (const time of ['first', 'second']) boots(t, start, time);
      recovers(t, start, CALM);
    });
for (const [name, wrong] of [
  ['the note is there', { mv: nth(1, '*unfinished.new*', 'after') }],
  ['the first file', { mv: nth(1, '*.calm-trial/cleanyourtv/*', 'after') }],
  ['the twentieth file', { mv: nth(20, '*.calm-trial/cleanyourtv/*', 'after') }],
  ['the start script', { mv: nth(1, '*.calm-trial/cleanyourtv/10-cleanyourtv-home*', 'after') }],
  ['the first app', { mv: nth(1, '*.calm-trial/applications/*', 'after') }],
  ['before the note goes', { mv: nth(1, '*backup/unfinished */replaced/*', 'kill') }],
  ['after the note went', { mv: nth(1, '*backup/unfinished */replaced/*', 'after') }],
])
  about('R46c', `the power goes in undo: ${name}, and the TV starts before the next one`, () => {
    const t = inUse();
    const r = t.run('undo', faulty(wrong));
    ok(r.code === null, name, `${r.code} ${r.text}`);
    for (const time of ['first', 'second']) boots(t, t.start, time);
    recovers(t, t.start, CALM);
  });
for (const [name, spoil] of [
  ['the launcher of before is not whole', t => fs.rmSync(path.join(t.D, 'app.prev/version.json'))],
  ['the archive is damaged', t => write(archive(t), 'not an archive')],
  ['the note is of somebody else', t => write(noteOf(t), 'something else\n')],
  ['the package is gone', t => fs.rmSync(t.at(DATA, 'services/com.cleanyourtv.manager.service'), { recursive: true })],
])
  about('R46', `a start of the TV cannot put it right: ${name}`, () => {
    const t = tv(candidate, LUMA),
      start = t.all();
    t.run('save');
    t.run('service', cutUpdate('mv', 1, '*/cleanyourtv/app.prev', 'after'));
    spoil(t);
    const note = fs.readFileSync(noteOf(t), 'utf8');
    for (const time of ['first', 'second']) {
      const b = t.boot();
      ok(
        b.code === 1 && b.started === '' && fs.readFileSync(noteOf(t), 'utf8') === note && t.chosen() === LUMA,
        `the ${time} start runs no service, no watchdog and no launcher, and Luma stays chosen`,
        b.started + b.log
      );
    }
    recovers(t, start, LUMA);
  });
// somebody updated the service after the trial's own update, and undo with its code is cut off on the way back
const foreignUpdate = t => {
  for (const f of ['actions.js', 'helper.js', 'live.js', 'watchdog.sh']) fs.appendFileSync(path.join(t.D, f), '\n# of a later version\n');
  write(path.join(t.D, 'later.js'), '// new in it\n', 0o644);
  fs.appendFileSync(t.at(DATA, 'applications/com.cleanyourtv.manager/index.html'), '<!-- later -->');
};
for (const [name, wrong, how = 'after'] of [
  ['before the first file', '*.calm-trial/cleanyourtv/*', 'kill'],
  ['after a new file was set aside', '*/cleanyourtv/later.js */replaced/*'],
  ['after the first file', '*.calm-trial/cleanyourtv/*'],
  ['after the service itself', '*.calm-trial/cleanyourtv/helper.js *'],
  ['after the first app', '*.calm-trial/applications/*'],
  ['before the note goes', '*backup/unfinished */replaced/*', 'kill'],
  ['after the note went', '*backup/unfinished */replaced/*'],
])
  about('R46d', `undo with its code is cut off: ${name}`, () => {
    const t = serving(inUse());
    foreignUpdate(t);
    const code = codeIn(t.run('undo', started('ok')));
    t.choose(NATIVE);
    const began = starts(t);
    let r = t.run('undo ' + code, { ...started('ok'), ...faulty({ mv: nth(1, wrong, how) }) });
    ok(code && r.code === null, name, `${code} ${r.code} ${r.text}`);
    boots(t, t.start, 'cut off');
    fs.rmSync(t.env.CALLS + '.service', { force: true });
    ok(starts(t) === began, 'and undo has not started it either');
    for (const time of ['', ' again']) {
      r = t.run('undo', started('ok'));
      ok(
        r.code === 3 && same(t.start, t, KEPT).yes && !fs.existsSync(noteOf(t)) && t.chosen() === CALM,
        `undo${time} without a code goes on to the end`,
        r.text
      );
    }
    ok(starts(t) === began + 1, 'the service of before is started once, when it is whole', programs(t));
  });
about('R46d', 'another change while an undo with its code is cut off', () => {
  const t = serving(inUse());
  foreignUpdate(t);
  const code = codeIn(t.run('undo', started('ok')));
  t.run('undo ' + code, { ...started('ok'), ...faulty({ mv: nth(2, '*.calm-trial/cleanyourtv/*', 'after') }) });
  fs.appendFileSync(path.join(t.D, 'watchdog.sh'), '# by hand\n');
  const before = t.all(),
    began = starts(t);
  let r;
  for (const step of ['undo', 'undo ' + code, 'undo']) {
    r = t.run(step, started('none'));
    ok(
      r.code === 1 && same(before, t, /developer\/\.calm-trial\//).yes && starts(t) === began,
      `${step === 'undo' ? step : 'the earlier code'}: nothing is started or changed`,
      r.text
    );
  }
  ok(/watchdog\.sh/.test(r.text) && !/helper\.js|later\.js/.test(r.text), 'only what is new is named', r.text);
  r = t.run('undo ' + codeIn(r), started('ok'));
  ok(r.code === 3 && same(t.start, t, KEPT).yes, 'its code finishes it', r.text);
});
// The files of somebody else on the way back, one cut after another. What was agreed to is a file as it was then, never its name
const agreed = t => fs.readFileSync(path.join(t.T, 'record/approved'), 'utf8').trim().split('\n');
const mark = (t, f, text) => fs.appendFileSync(path.join(t.D, f), `\n# ${text}\n`);
/** Somebody changed these files, undo showed its code, and undo with that code is cut off. */
const cutWithCode = (files, pattern, how = 'after', nr = 1) => {
  const t = serving(inUse());
  for (const f of files) mark(t, f, 'edit A');
  t.code = codeIn(t.run('undo', started('ok')));
  t.choose(NATIVE);
  const r = t.run('undo ' + t.code, { ...started('ok'), ...faulty({ mv: nth(nr, pattern, how) }) });
  ok(
    t.code && r.code === null && fs.existsSync(noteOf(t)) && agreed(t).length === files.length,
    'the power goes, with the note there',
    r.text
  );
  return t;
};
/** Without the right code nothing happens, however often it is tried: no file, no note, no start, and no word of success. */
const holds = (t, named, more = {}) => {
  fs.rmSync(t.at('media/developer/.calm-trial'), { recursive: true, force: true }); // the copy unpacked: every undo begins without it
  const before = t.all(),
    kept = trialFiles(t),
    began = starts(t);
  let r;
  for (const step of ['undo', 'undo ' + t.code, 'undo 00000000', 'undo', 'undo']) {
    r = t.run(step, { ...started('none'), ...more });
    ok(
      r.code === 1 &&
        same(before, t).yes &&
        trialFiles(t) === kept &&
        starts(t) === began &&
        fs.existsSync(noteOf(t)) &&
        t.chosen() === NATIVE,
      `${step}: nothing is replaced, started or called done`,
      `${r.code} ${r.text}${same(before, t).text}`
    );
  }
  const listed = (r.text.match(/^ {2}[a-z]+ [a-z]+ \S+$/gm) || []).map(l => l.split('/').pop()).sort();
  ok(codeIn(r) && codeIn(r) !== t.code && listed.join() === [...named].sort().join(), `it names ${named} and shows a new code`, r.text);
  // with every program file back the start script of before is in its place too, and starts what is whole but for the edit
  if (differ(t.start, t.all()).filter(f => SERVICE.test(f)).length > named.length) boots(t, t.start, 'while it waits');
  return codeIn(r);
};
/** To the end: the programs of before, one start of the service, and every edit kept aside. */
const finishes = (t, step, edits, began) => {
  for (const time of [step, 'undo', 'undo']) {
    const r = t.run(time, started('ok'));
    ok(
      r.code === 3 && same(t.start, t, KEPT).yes && !fs.existsSync(noteOf(t)) && t.chosen() === CALM,
      `${time}: the programs of before, with their modes`,
      r.text + same(t.start, t, KEPT).text
    );
  }
  ok(starts(t) === began + 1, 'the service is started once, when it is whole', programs(t));
  for (const [f, text] of edits) {
    const runs = fs.readdirSync(path.join(t.T, 'replaced')).map(n => path.join(t.T, 'replaced', n, 'cleanyourtv', f));
    ok(
      runs.some(x => fs.existsSync(x) && fs.readFileSync(x, 'utf8').includes(`# ${text}\n`)),
      `${f} with ${text} is in replaced/`
    );
  }
};
about('R49a', 'the only file agreed to changes again while undo is cut off', () => {
  const t = cutWithCode(['helper.js'], '*.calm-trial/cleanyourtv/*', 'kill'),
    began = starts(t);
  mark(t, 'helper.js', 'edit B');
  const code = holds(t, ['helper.js']);
  ok(/# edit A\n[^]*# edit B\n/.test(fs.readFileSync(path.join(t.D, 'helper.js'), 'utf8')), 'the newer edit is still in its place');
  finishes(t, 'undo ' + code, [['helper.js', 'edit B']], began);
});
about('R49a', 'what was agreed to cannot be read', () => {
  const t = cutWithCode(['helper.js'], '*.calm-trial/cleanyourtv/*', 'kill'),
    began = starts(t),
    list = path.join(t.T, 'record/approved');
  mark(t, 'helper.js', 'edit B');
  fs.rmSync(t.at('media/developer/.calm-trial'), { recursive: true, force: true });
  const before = t.all();
  fs.chmodSync(list, 0);
  for (const step of ['undo', 'undo ' + t.code]) {
    const r = t.run(step, started('none'));
    ok(
      r.code === 5 && /NOT VERIFIED/.test(r.text) && same(before, t).yes && starts(t) === began && fs.existsSync(noteOf(t)),
      `${step}: not verified, and nothing was changed`,
      r.text
    );
  }
  fs.chmodSync(list, 0o600);
  const r = t.run('undo', started('none'));
  finishes(t, 'undo ' + codeIn(r), [['helper.js', 'edit B']], began);
});
about('R49b', 'one of two files agreed to changes again, and the power goes a second time', () => {
  const t = cutWithCode(['helper.js', 'live.js'], '*.calm-trial/cleanyourtv/*', 'kill'),
    began = starts(t);
  mark(t, 'helper.js', 'edit B');
  const code = holds(t, ['helper.js']);
  t.run('undo ' + code, { ...started('ok'), ...faulty({ mv: nth(1, '*.calm-trial/cleanyourtv/*', 'kill') }) });
  ok(agreed(t).length === 2, 'the file that is still the same stays agreed to', agreed(t).join('\n'));
  finishes(
    t,
    'undo',
    [
      ['helper.js', 'edit B'],
      ['live.js', 'edit A'],
    ],
    began
  );
});
about('R49b', 'a file that is back already is changed again', () => {
  const t = cutWithCode(['helper.js', 'live.js'], '*.calm-trial/cleanyourtv/helper.js *'),
    began = starts(t);
  ok(!/edit A/.test(fs.readFileSync(path.join(t.D, 'helper.js'), 'utf8')), 'the one of before is in its place');
  mark(t, 'helper.js', 'edit C');
  finishes(
    t,
    'undo ' + holds(t, ['helper.js']),
    [
      ['helper.js', 'edit A'],
      ['helper.js', 'edit C'],
      ['live.js', 'edit A'],
    ],
    began
  );
});
about('R49b', 'everything agreed to is back, and then somebody changes something else', () => {
  const t = cutWithCode(['helper.js'], '*backup/unfinished */replaced/*', 'kill'),
    began = starts(t);
  mark(t, 'watchdog.sh', 'edit C');
  finishes(t, 'undo ' + holds(t, ['watchdog.sh']), [['watchdog.sh', 'edit C']], began);
});
about('R49b', 'only the mode of a file agreed to changes', () => {
  const t = cutWithCode(['helper.js'], '*.calm-trial/cleanyourtv/*', 'kill'),
    began = starts(t);
  fs.chmodSync(path.join(t.D, 'helper.js'), 0o700);
  finishes(t, 'undo ' + holds(t, ['helper.js']), [['helper.js', 'edit A']], began);
});
for (const [name, how] of [
  ['a file agreed to is gone', t => fs.rmSync(path.join(t.D, 'helper.js'))],
  ['only the mode of a file of the trial changes', t => fs.chmodSync(path.join(t.D, 'live.js'), 0o700)],
])
  about('R49b', `${name}: there is nothing to lose, and undo goes on`, () => {
    const t = cutWithCode(['helper.js'], '*.calm-trial/cleanyourtv/*', 'kill'),
      began = starts(t);
    how(t);
    boots(t, t.start, 'cut off');
    finishes(t, 'undo', [], began);
  });
about('R49b', 'what was agreed to for one undo does not count for the next', () => {
  const t = serving(inUse());
  mark(t, 'helper.js', 'edit A');
  t.code = codeIn(t.run('undo', started('ok')));
  // cut off before anything of it began
  t.run('undo ' + t.code, { ...started('ok'), ...faulty({ mv: nth(1, '*record/service.new *', 'kill') }) });
  const r = t.run('undo', started('ok'));
  ok(r.code === 4 && codeIn(r) && /edit A/.test(fs.readFileSync(path.join(t.D, 'helper.js'), 'utf8')), 'it asks again', r.text);
});
about('R49b', 'an app that was half installed and half removed gets a file of somebody else', () => {
  const licence = fs.readFileSync(path.join(inUse().apps, NATIVE, 'LICENSE'), 'utf8'),
    t = tv(candidate);
  t.run('save');
  t.run('add', faulty({ mv: nth(1, `*record/${NATIVE}.new *`, 'after') })); // "adding" is written, nothing else
  const folder = path.join(t.apps, NATIVE);
  write(path.join(folder, 'LICENSE'), licence, 0o644);
  t.run('undo', faulty({ mv: nth(1, `*record/${NATIVE}.new *`, 'after') })); // and "removing"
  ok(record(t, NATIVE) === 'removing' && t.has(NATIVE), 'the power went between the two');
  write(path.join(folder, 'of-mine.txt'), 'of somebody else');
  const r = t.run('undo');
  ok(r.code === 4 && fs.existsSync(path.join(folder, 'of-mine.txt')), 'it stays, and undo says so', r.text);
});
about('R49b', 'a preview of settings that did not change counts them', () => {
  const t = tv(candidate);
  t.run('save');
  const r = t.run('preview usage');
  ok(r.good && LINE('usage', 0, 0, 0, 1).test(r.text), 'one file, the same', r.text);
});
// ---- R49d: what else somebody can have put there
/** The files below replaced/ that hold this text. */
const setAside = (t, text) => {
  const found = [],
    look = d => {
      for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) {
        const f = path.join(d, n),
          s = fs.lstatSync(f);
        if (s.isDirectory()) look(f);
        else if (s.isFile() && s.size < 1e6 && fs.readFileSync(f, 'utf8').includes(text))
          found.push(path.relative(path.join(t.T, 'replaced'), f));
      }
    };
  look(path.join(t.T, 'replaced'));
  return found;
};
/** undo names these, changes nothing and shows a code; with the code everything is as before, also when it is run again. */
const named = (t, names) => {
  const r = t.run('undo', started('ok'));
  ok(r.code !== 3 && codeIn(r) && names.every(n => r.text.includes(n)), `undo names ${names.join(', ')} and shows a code`, r.text);
  finished(t, 'undo ' + codeIn(r));
};
const finished = (t, step) => {
  for (const time of [step, 'undo']) {
    const r = t.run(time, started('ok')),
      now = same(t.start, t, KEPT);
    ok(
      r.code === 3 && now.yes && !fs.existsSync(noteOf(t)) && fs.existsSync(path.join(t.T, 'ended')),
      `${time}: everything is as before`,
      r.text + now.text
    );
  }
};
about('R49d', 'a start script of somebody else', () => {
  const t = serving(inUse()),
    f = t.at('var/lib/webosbrew/init.d/10-cleanyourtv-home'),
    text = fs.readFileSync(f, 'utf8');
  fs.rmSync(f);
  write(f, text + '\n# of mine\n', 0o755);
  write(f + '.bak', 'my own copy\n');
  named(t, ['10-cleanyourtv-home', '10-cleanyourtv-home.bak']);
  ok(setAside(t, '# of mine').length === 1 && setAside(t, 'my own copy').length === 1, 'both are kept', setAside(t, 'my own').join());
});
for (const file of ['appinfo.json', 'index.html'])
  about('R49d', `the ${file} of the manager is changed while undo is cut off`, () => {
    for (const agreedTo of [true, false]) {
      const t = serving(inUse()),
        f = path.join(t.apps, 'com.cleanyourtv.manager', file),
        cut = { ...started('ok'), ...faulty({ mv: nth(1, '*.calm-trial/cleanyourtv/*', 'kill') }) };
      let step = 'undo';
      if (agreedTo) {
        fs.appendFileSync(f, '\nedit A\n');
        step += ' ' + codeIn(t.run('undo', started('ok')));
      }
      ok(t.run(step, cut).code === null, 'the power goes');
      fs.appendFileSync(f, '\nedit B\n');
      const began = starts(t);
      const r = t.run('undo', started('none'));
      ok(
        r.code === 1 && codeIn(r) && r.text.includes(file) && /edit B/.test(fs.readFileSync(f, 'utf8')) && starts(t) === began,
        'the newer edit is named and stays',
        r.text
      );
      finished(t, 'undo ' + codeIn(r));
      ok(setAside(t, 'edit B').length === 1, 'with its code it is kept');
    }
  });
about('R49d', 'the update was cut off after the installer had written its manifests anew', () => {
  const t = tv(candidate);
  t.run('save');
  t.run('add');
  const before = new Map([...t.all()].filter(([k]) => !k.includes(NATIVE) && !k.includes(LIVE)));
  const f = path.join(t.apps, 'com.cleanyourtv.manager/appinfo.json');
  t.run('service', faulty({ sh: 'case "$1" in */bootstrap.sh) kill -9 $PPID; exit 1 ;; esac\nexec $REAL "$@"' }));
  ok(record(t, 'service') === 'begun', 'it began');
  fs.writeFileSync(f, JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8'))));
  let r = t.run('undo', faulty({ mv: nth(1, '*.calm-trial/applications/*', 'kill') }));
  ok(r.code === null, 'its undo is cut off too', r.text);
  r = t.run('undo');
  ok(r.good || r.code === 3, 'and goes on without a code', r.text);
  ok(
    differ(before, t.all()).filter(k => !KEPT.test(k) && !/calm-trial/.test(k)).length === 0,
    'to what was there before',
    differ(before, t.all()).join('\n')
  );
});
about('R49d', 'the folder app/ is a link to a folder of somebody', () => {
  const t = serving(inUse()),
    mine = t.at('media/developer/my-app'),
    page = path.join(mine, 'index.html');
  fs.renameSync(path.join(t.D, 'app'), mine);
  fs.symlinkSync(mine, path.join(t.D, 'app'));
  fs.appendFileSync(page, 'my own page');
  const before = fs.readFileSync(page, 'utf8'),
    list = fs.readdirSync(mine).join();
  const r = t.run('undo', started('ok'));
  ok(codeIn(r) && /added service cleanyourtv\/app\n/.test(r.text), 'the link is named', r.text);
  const with1 = t.run('undo ' + codeIn(r), started('ok')),
    left = differ(t.start, t.all()).filter(k => !KEPT.test(k) && !/my-app|calm-trial/.test(k));
  ok(
    with1.code === 3 && !left.length && !fs.lstatSync(path.join(t.D, 'app')).isSymbolicLink(),
    'the folder of before is there',
    with1.text + left
  );
  ok(fs.readFileSync(page, 'utf8') === before && fs.readdirSync(mine).join() === list, 'nothing was written through the link');
  ok(t.run('undo', started('ok')).code === 3, 'and it stays so');
});
about('R49d', 'other things in the place of files and folders', () => {
  const t = serving(inUse()),
    picker = path.join(t.apps, 'com.cleanyourtv.picker'),
    own = t.at('media/developer/own-folder');
  fs.rmSync(path.join(t.D, 'live.js'));
  write(path.join(t.D, 'live.js/note.txt'), 'my note in a folder');
  fs.rmSync(path.join(t.D, 'apps.js'));
  fs.mkdirSync(path.join(t.D, 'apps.js'));
  fs.rmSync(path.join(t.D, 'fetch.js'));
  write(path.join(own, 'x'), 'mine');
  fs.symlinkSync(own, path.join(t.D, 'fetch.js'));
  fs.rmSync(path.join(t.D, 'licenses'), { recursive: true });
  write(path.join(t.D, 'licenses'), 'a file named licenses');
  fs.rmSync(picker, { recursive: true });
  fs.symlinkSync('/nowhere-at-all', picker);
  for (const n of ['my note ', ' two  spaces', '-n', 'back\\name', 'star*']) write(path.join(t.D, 'app', n), 'named ' + n);
  const r = t.run('undo', started('ok'));
  ok(codeIn(r) && /and \d+ more\. All of them: cat /.test(r.text), 'more than twelve: it says where all of them are', r.text);
  const all = fs.readFileSync(path.join(t.T, 'changed-files.txt'), 'utf8');
  ok(
    [
      'live.js/note.txt',
      'fetch.js',
      'licenses',
      'com.cleanyourtv.picker',
      'app/my note ',
      'app/ two  spaces',
      'app/-n',
      'app/back\\name',
      'app/star*',
    ].every(n => all.includes(n + '\n')),
    'every one is in that list',
    all
  );
  const with1 = t.run('undo ' + codeIn(r), started('ok')),
    left = differ(t.start, t.all()).filter(k => !KEPT.test(k) && !/own-folder|calm-trial/.test(k));
  ok(with1.code === 3 && !left.length && !fs.existsSync(noteOf(t)), 'its code brings back everything of before', with1.text + left);
  ok(fs.readdirSync(own).join() === 'x', 'nothing was put into the folder behind a link');
  ok(
    [
      'my note in a folder',
      'a file named licenses',
      'named my note ',
      'named  two  spaces',
      'named -n',
      'named back\\name',
      'named star*',
    ].every(x => setAside(t, x).length === 1),
    'and all of it is kept'
  );
});
for (const how of ['kill', 'after'])
  about(
    'R49d',
    `the list of what was installed is cut off while it is written, ${how === 'kill' ? 'and not' : 'but'} put in its place`,
    () => {
      const t = tv(candidate);
      t.run('save');
      const half = `case "$*" in *'\\1  '*) $REAL "$@" | head -n 5; exit 0 ;; esac\nexec $REAL "$@"`;
      t.run('add', faulty({ sed: half, mv: nth(1, `*record/${NATIVE}.files.new *`, how) }));
      ok(record(t, NATIVE) === 'adding' && t.has(NATIVE), 'it was installed, and the power goes');
      ok(t.run('undo', { FAIL: NATIVE }).code === 1, 'the installer does not remove it the first time');
      const r = t.run('undo');
      ok(
        (r.good || r.code === 3) && !t.has(NATIVE) && fs.existsSync(path.join(t.T, 'ended')),
        'the second time undo knows it as its own',
        r.text
      );
    }
  );
for (const [text, name] of [
  ['', 'empty'],
  ['undoing', 'without its number'],
  [null, 'gone'],
])
  about('R49d', `undo was cut off and what it wrote down is ${name}`, () => {
    const t = serving(inUse());
    t.run('undo', { ...started('ok'), ...faulty({ mv: nth(1, '*.calm-trial/cleanyourtv/*', 'kill') }) });
    const f = path.join(t.T, 'record/service');
    if (text === null) fs.rmSync(f);
    else fs.writeFileSync(f, text);
    fs.rmSync(t.at('media/developer/.calm-trial'), { recursive: true, force: true });
    const before = t.all(),
      r = t.run('undo', started('none'));
    ok(r.code === 1 && codeIn(r) && same(before, t).yes && /is lost/.test(r.text), 'it says so and shows a code', r.text);
    finished(t, 'undo ' + codeIn(r));
  });
// ---- R49c: home from the folder of a trial that has ended
/** One trial begun and ended with this Home, and a second one under way with that one. */
const twoTrials = (first, second) => {
  const t = tv(candidate, first);
  ok(t.run('save').good && t.run('add').good && t.run('undo').code < 4, 'the first trial has ended');
  t.choose(second);
  t.two = t.folder('calm-trial-2', candidate);
  ok(t.two.run('save').good && t.two.run('add').good, 'the second one is under way');
  t.choose(NATIVE);
  return t;
};
const nameOf = home => home || "LG's own";
/** Everything but the choice of Home: apps, programs, settings, and what both trials keep. */
const allBut = t => new Map([...t.all()].filter(([f]) => !/homechooser\/home$/.test(f)));
for (const [first, second] of [
  [CALM, LUMA],
  [LUMA, CALM],
  [CALM, null],
  [null, LUMA],
  [CALM, ''], // a file with nothing in it is LG's own too
])
  about('R49c', `the ended trial had ${nameOf(first)}, the one under way ${nameOf(second)}`, () => {
    const t = twoTrials(first, second),
      before = allBut(t),
      kept = [trialFiles(t), trialFiles(t.two)].join();
    for (const [name, one] of [
      ['the wrong folder', t],
      ['the wrong folder again', t],
      ['the right folder', t.two],
    ]) {
      t.choose(NATIVE);
      const r = one.run('home');
      ok(
        r.code === 0 && (t.chosen() || '') === (second || '') && r.text.includes(`Home is ${nameOf(second)} again`),
        `${name}: ${nameOf(second)}, and it says so`,
        r.text
      );
      ok(/calm-trial-2/.test(r.text) && (one !== t || /has ended/.test(r.text)), 'and names the folder of the trial under way', r.text);
      const again = one.run('home');
      ok(
        again.code === 0 && (t.chosen() || '') === (second || '') && /nothing was changed/.test(again.text),
        'a second time it changes nothing',
        again.text
      );
    }
    t.choose(LUMA);
    ok(t.run('home').code === 0 && t.chosen() === LUMA, 'another choice of the person stays');
    ok(!differ(before, allBut(t)).length && [trialFiles(t), trialFiles(t.two)].join() === kept, 'no app, program or copy was changed');
  });
for (const [name, spoil, env] of [
  ['the Home of the trial under way is not installed any more', t => fs.rmSync(path.join(t.apps, LUMA), { recursive: true })],
  ['its copy does not say which one', t => fs.rmSync(path.join(t.two.T, 'before/home'))],
  ['its copy names no app', t => write(path.join(t.two.T, 'before/chosen'), '../../etc\n')],
  ['the disk is full', () => {}, faulty({ cp: 'exit 1', mkdir: 'exit 1' })],
  ['nobody can say which trial is under way', t => fs.cpSync(t.two.T, t.two.T + 'b', { recursive: true })],
  ['the other one has ended too', t => fs.copyFileSync(path.join(t.two.T, 'before/id'), path.join(t.two.T, 'ended'))],
])
  about('R49c', `the wrong folder, and ${name}`, () => {
    const t = twoTrials(CALM, LUMA);
    spoil(t);
    const r = t.run('home', env);
    ok(r.code === 0 && t.chosen() === null && /Home is LG's own again/.test(r.text), "LG's own, never the one of the ended trial", r.text);
  });
about('R49c', 'a folder in which nothing was begun', () => {
  const t = tv(candidate, LUMA);
  t.run('save');
  t.run('add');
  t.choose(NATIVE);
  const r = t.folder('calm-trial-2', candidate).run('home');
  ok(r.code === 0 && t.chosen() === LUMA, 'the Home of the trial under way', r.text);
});
about('R49c', 'undo from the folder of an ended trial while another is under way', () => {
  const t = twoTrials(CALM, LUMA);
  t.two.run('service');
  const before = t.all();
  for (const step of ['undo', 'undo 00000000']) {
    const r = t.run(step);
    ok(
      r.code === 1 && /calm-trial-2\/trial\.sh undo/.test(r.text) && !codeIn(r) && same(before, t).yes,
      `${step} names the right folder and changes nothing`,
      r.text
    );
  }
  ok(t.two.run('undo').code === 3 && t.chosen() === LUMA && t.run('undo').code === 3, 'the right one ends it');
});
about('R49c', "a file with nothing in it is LG's own Home for undo too", () => {
  const t = tv(candidate);
  t.choose('');
  t.run('save');
  t.run('add');
  t.choose(NATIVE);
  const r = t.run('undo');
  ok(
    r.code === 3 && t.chosen() === null && !t.has(NATIVE) && /it was LG's own|Home is LG's own again/.test(r.text),
    'undo comes to its end',
    r.text
  );
});
about('R46e', 'an update that nobody can repair, in a trial with only save and add', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('add');
  edit(t);
  write(noteOf(t), 'launcher\nwas 0123\n');
  write(archive(t), 'not an archive');
  const before = t.all();
  let r;
  for (const time of ['', ' again']) {
    r = t.run('undo');
    ok(r.code === 1 && /Restart the TV/.test(r.text) && codeIn(r) && same(before, t).yes, `undo${time} stops and shows a code`, r.text);
  }
  r = t.run('undo ' + codeIn(r));
  ok(
    (r.code === 0 || r.code === 3) && same(start, t, KEPT).yes && !fs.existsSync(noteOf(t)),
    'which brings back everything from the copy',
    r.text
  );
  ok(fs.readFileSync(archive(t), 'utf8') === 'not an archive', 'and leaves the archive');
});
about('R46e', 'an update begins while undo ends', () => {
  const t = inUse();
  const lock = 'tmp/cytv-setup.lock';
  const r = t.run('undo', { THEN: JSON.stringify({ after: `remove ${NATIVE}`, write: { [lock]: 'of the update' } }) });
  ok(r.code === 3 && fs.existsSync(t.at(lock)), 'its lock stays', r.text);
});
about('R46', 'after a recovery the next update is an ordinary one', () => {
  const t = tv(candidate),
    start = t.all();
  t.run('save');
  t.run('service', cutUpdate('mv', 1, '*/cleanyourtv/app.prev', 'after'));
  boots(t, start, 'cut off');
  recovers(t, start, CALM);
  const two = t.folder('calm-trial-2', candidate);
  ok(two.run('save').good && two.run('service').good && !fs.existsSync(noteOf(t)), 'the update of a second trial goes through');
  const b = t.boot();
  ok(b.started === 'helper,watchdog' && which(t, start, newer()) === 'after', 'and nothing of the first comes back at a start', b.log);
  ok(two.run('undo').code === 3 && same(start, t, KEPT).yes, 'its undo comes back to before');
});

let n = 0;
for (const c of cases) {
  if (only && c.task !== only) continue;
  if (n++ % parts !== part - 1) continue;
  console.log(`---- ${c.task} ${c.name}`);
  try {
    c.fn();
  } catch (e) {
    ok(false, c.name, e.stack);
  }
  clear([...usedBefore.values()]);
}
if (table.length)
  console.log(['     interrupted right after | state left behind | next undo | files that differ', ...table].join('\n     '));
console.log(bad ? `${bad} failed` : `recovery passed, ${good} checks`);
process.exit(bad || !good ? 1 : 0);
