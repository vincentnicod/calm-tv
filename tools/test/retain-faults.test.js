// Settings kept by "uninstall.sh --keep-config" (helper/retain.js) when the disk fails or the power goes: at each single change on the disk
// there has to be one place that has all of them.
const fs = require('fs'),
  path = require('path');
const { ok, run, req, tmp } = require('./lib');
const { during, everywhere, tree, rm, put } = require('./faults');
const { keep, finish, recover, sealed, SEAL } = req('retain');

fs.fsyncSync = () => {}; // only costs time here, faults.js counts and fails it all the same

const box = path.join(tmp, 'box'),
  D = path.join(box, 'cleanyourtv'),
  K = D + '.keep',
  R = D + '.removed',
  E = path.join(box, 'cytv-keep'); // of the versions before there was a D.keep
// two generations: what was set before the first copy, and what the service wrote as its last act
const FIRST = 1,
  LAST = 2;
const settings = (dir, n) => {
  put(dir, 'config.json', JSON.stringify({ dock: ['film'], generation: n, vpn: { server: 'made-up' } }));
  put(dir, 'usage.json', JSON.stringify({ film: n }));
  put(dir, 'native/profile.json', JSON.stringify({ schemaVersion: 1, generation: n }));
};
/** The generation a folder holds completely, 0 when it holds none. */
const generation = dir => {
  try {
    const read = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const n = [read('config.json').generation, read('usage.json').film, read('native/profile.json').generation];
    return n[0] === n[1] && n[1] === n[2] ? n[0] : 0;
  } catch (_) {
    return 0;
  }
};
const where = () =>
  fs
    .readdirSync(box)
    .filter(n => generation(path.join(box, n)))
    .map(n => n.replace('cleanyourtv', 'D') + ' ' + generation(path.join(box, n)))
    .join(', ');
const fresh = () => {
  rm(box);
  fs.mkdirSync(box);
  settings(D, FIRST);
  put(D, 'uninstall.sh', 'the way to try again');
};

// How it was until the third review: the copy of before was deleted first, and the shell moved the folders without looking.
// It stays here to show that these tests see a lost generation.
const old = {
  publish() {
    fs.unlinkSync(path.join(K, 'config.json'));
    fs.unlinkSync(path.join(K, 'usage.json'));
    fs.unlinkSync(path.join(K, 'native/profile.json'));
    fs.rmdirSync(path.join(K, 'native'));
    fs.rmdirSync(K);
    fs.renameSync(K + '.part', K);
  },
  swap() {
    try {
      fs.renameSync(D, R);
      fs.renameSync(K, D);
    } catch (_) {}
  },
};

run(async () => {
  const before = () => {
    fresh();
    settings(K, FIRST);
    settings(D, LAST);
    settings(K + '.part', LAST);
  };
  before();
  const good = during(old.publish, 0, '');
  ok(good.changes.length === 6 && where() === 'D 2, D.keep 2', 'the fixture tells the two generations apart: ' + where());
  before();
  const r = during(old.publish, 6, 'error');
  rm(K + '.part'); // what its error handler did
  ok(r.error.code === 'EIO' && where() === 'D 2', 'the control: the last rename fails, and no copy is left: ' + where());
  old.swap();
  ok(where() === 'D.removed 2' && !fs.existsSync(D), 'then the folders are moved, and only the one to be deleted has them: ' + where());

  let lost = 0;
  const seen = everywhere(before, old.publish, () => (lost += generation(K) || generation(K + '.part') === LAST ? 0 : 1));
  ok(
    seen.total === 6 && seen.n === 30,
    'every change is tried as an error, a dead disk and a power cut before it, after it and with what was not synced lost'
  );
  const names = Object.keys(tree(box));
  ok(
    names.length > 5 && Object.keys(tree(box)).every(n => !/made-up/.test(tree(box)[n])),
    'names, modes and checksums are noted, no contents'
  );
  ok(lost === 0, 'a copy that is ready beside it is seen as one');

  // ---- the real copying
  const D2 = () => generation(D) === LAST;
  const copies = () => [K, K + '.old', K + '.part'].filter(d => sealed(d)).map(d => generation(d));
  const make = () => {
    fresh();
    keep(D);
    settings(D, LAST);
  };
  const untouched = JSON.stringify((make(), tree(D)));
  let wrong = [];
  let all = everywhere(
    make,
    () => keep(D),
    (r, at, how) => {
      const step = at + ' ' + how + ' ' + r.changes[at - 1].split(box).join('');
      if (!D2() || JSON.stringify(tree(D)) !== untouched) wrong.push('the original, ' + step);
      if (!copies().length) wrong.push('no copy, ' + step);
      // said to be kept only when it is: the new one, in its place
      if (r.value && !(sealed(K) && generation(K) === LAST)) wrong.push('said and not done, ' + step);
      const again = keep(D);
      if (generation(K) !== LAST || again.files['config.json'] !== sealed(K).files['config.json']) wrong.push('the next one, ' + step);
      if (fs.readdirSync(box).join() !== 'cleanyourtv,cleanyourtv.keep') wrong.push('left over ' + fs.readdirSync(box) + ', ' + step);
    },
    ['EIO', 'ENOSPC']
  );
  ok(
    all.total > 15 && !wrong.length,
    all.n + ' faults at ' + all.total + ' changes: the original and a whole copy are always there ' + wrong.slice(0, 4)
  );

  // the first copy ever
  wrong = [];
  all = everywhere(
    fresh,
    () => keep(D),
    (r, at, how) => {
      if (generation(D) !== FIRST) wrong.push(at + how);
      if (r.value && !sealed(K)) wrong.push('said and not done ' + at + how);
      keep(D);
      if (generation(K) !== FIRST || fs.existsSync(K + '.part')) wrong.push('the next one ' + at + how);
    }
  );
  ok(all.total > 12 && !wrong.length, all.n + ' faults of the first copy ' + wrong.slice(0, 4));

  make();
  const made = keep(D);
  ok(made.generation === 2 && generation(K) === LAST, 'each copy has the next number');
  const ino = fs.statSync(K).ino;
  ok(
    !during(() => keep(D), 0, '').changes.some(c => /^(write|rename|mkdir)/.test(c)) && fs.statSync(K).ino === ino,
    'a copy that fits already is not made again'
  );
  ok(
    sealed(K) && !JSON.stringify(sealed(K)).includes('made-up') && (fs.statSync(path.join(K, SEAL)).mode & 0o777) === 0o600,
    'the seal has names and checksums, nothing else'
  );

  // a seal is broken by every change
  const spoil = [
    ['a file is missing', () => fs.unlinkSync(path.join(K, 'usage.json'))],
    ['a file is changed', () => fs.appendFileSync(path.join(K, 'native/profile.json'), ' ')],
    ['a file is too much', () => put(K, 'native/guest.json', '{}')],
    ['a link', () => (fs.unlinkSync(path.join(K, 'usage.json')), fs.symlinkSync(path.join(D, 'usage.json'), path.join(K, 'usage.json')))],
    ['the seal is cut short', () => fs.writeFileSync(path.join(K, SEAL), fs.readFileSync(path.join(K, SEAL), 'utf8').slice(0, 40))],
    ['the seal is missing', () => fs.unlinkSync(path.join(K, SEAL))],
  ];
  const broken = spoil.filter(([, change]) => {
    make();
    keep(D);
    change();
    return !sealed(K) && keep(D) && generation(K) === LAST;
  });
  ok(broken.length === spoil.length, 'a copy does not count, and is made again, when: ' + spoil.map(x => x[0]).join(', '));

  // damaged files are told apart from good ones
  fresh();
  put(D, 'native/profile.json', '{"schemaVersion": 1, "gen');
  const odd = keep(D);
  ok(
    odd.damaged.join() === 'native/profile.json' &&
      fs.readFileSync(path.join(K, 'native/profile.json'), 'utf8') === '{"schemaVersion": 1, "gen',
    'a damaged profile is kept as it is, and named'
  );
  make();
  put(D, 'native/profile.json', '');
  const refused = during(() => keep(D), 0, '');
  ok(
    refused.error && /profile\.json is damaged now/.test(refused.error.message) && generation(K) === FIRST && !refused.changes.length,
    'it never takes the place of a good one'
  );
  fs.renameSync(K, K + '.old');
  ok(/damaged now/.test(String(during(() => keep(D), 0, '').error)) && generation(K + '.old') === FIRST, 'nor of one that was put aside');
  fresh();
  fs.mkdirSync(R);
  ok(
    /earlier removal/.test(during(() => keep(D), 0, '').error.message) && fs.existsSync(R),
    'a folder from an earlier removal is not deleted unseen'
  );

  // ---- the end: the copy takes the place of the folder
  const ready = () => {
    make();
    put(D, 'native/guest.json', 'made-up-secret');
    put(D, 'phone/key.pem', 'made-up-secret');
    keep(D);
  };
  ready();
  const last = during(() => finish(D), 0, '');
  ok(
    !last.error &&
      where() === 'D 2' &&
      Object.keys(tree(box)).join() ===
        'cleanyourtv/,cleanyourtv/config.json,cleanyourtv/native/,cleanyourtv/native/profile.json,cleanyourtv/usage.json',
    'only the settings are left, in the folder where a setup looks'
  );
  wrong = [];
  const left = { back: 0, done: 0, later: 0 };
  all = everywhere(
    ready,
    () => finish(D),
    (r, at, how) => {
      const step = at + ' ' + how + ' ' + r.changes[at - 1].split(box).join('') + ' -> ' + where();
      if (![D, K, R].some(d => generation(d) === LAST)) wrong.push('lost, ' + step);
      if (!r.error && where() !== 'D 2') wrong.push('said and not done, ' + step);
      if (r.error && !r.cut) {
        // the disk failed and the program could still act: all is as before, or the settings are in place and only something to delete is left
        const before = fs.existsSync(path.join(D, 'uninstall.sh')) && generation(D) === LAST && !!sealed(K) && !fs.existsSync(R);
        const after = r.error.kept && generation(D) === LAST && !fs.existsSync(path.join(D, 'native/guest.json'));
        const stuck =
          how.startsWith('dead') && fs.existsSync(path.join(R, 'uninstall.sh')) && generation(R) === LAST && !!(sealed(K) || sealed(D));
        if (!before && !after && !stuck) wrong.push('neither, ' + step);
        left[before ? 'back' : after ? 'done' : 'later']++;
        if (before && (keep(D), finish(D), where() !== 'D 2')) wrong.push('the next one, ' + step);
      }
    }
  );
  ok(
    all.total > 12 && !wrong.length && left.back > 2 && left.done > 10,
    all.n +
      ' faults at the end: ' +
      left.back +
      ' times taken back, ' +
      left.done +
      ' times only something to delete is left, ' +
      left.later +
      ' times the disk took nothing more and both copies are named ' +
      wrong.slice(0, 4)
  );
  ready();
  put(D, 'usage.json', '{"film": 3}');
  const late = during(() => finish(D), 0, '');
  ok(
    /not the last state/.test(late.error.message) && !late.changes.length,
    'a copy from before the last change is refused, nothing is moved'
  );
  ready();
  fs.mkdirSync(R);
  ok(
    /earlier removal/.test(during(() => finish(D), 0, '').error.message) && fs.existsSync(path.join(D, 'uninstall.sh')),
    'so is a place that is taken'
  );

  // ---- a setup after it: what an interrupted removal left is settled before anything is made
  const copyOf = (to, n) => {
    // a sealed copy of generation n, made by the real code
    const other = path.join(tmp, 'other');
    rm(other, other + '.keep', to);
    settings(other, n);
    for (let i = 0; i < n; i++) keep(other), fs.appendFileSync(path.join(other, 'usage.json'), ' ');
    settings(other, n);
    keep(other);
    fs.renameSync(other + '.keep', to);
  };
  const orig = (dir, n) => {
    settings(dir, n);
    put(dir, 'native/guest.json', 'made-up-secret');
    put(dir, 'uninstall.sh', 'x');
  };
  const secret = mark =>
    Object.keys(fs.existsSync(D) ? tree(D) : {})
      .filter(n => !n.endsWith('/') && fs.readFileSync(path.join(D, n), 'utf8').includes(mark))
      .join();
  const S = {
    'nothing there': [() => {}, 0],
    'only the kept copy': [() => copyOf(K, 2), 2, /back/],
    'the kept copy and the folder of before': [() => (orig(R, 2), rm(K), keepFrom(R, K)), 2, /back/],
    'an older copy, the last state only in the folder of before': [() => (copyOf(K, 1), orig(R, 2)), 2, /back/],
    'only the folder of before': [() => orig(R, 2), 2, /back/],
    'the copy aside, the new one not in place': [() => (copyOf(K + '.old', 1), copyOf(K + '.part', 2)), 2, /back/],
    'two generations': [() => (copyOf(K, 2), copyOf(K + '.old', 1)), 2, /back/],
    'half a copy and the one before it': [() => (copyOf(K, 1), put(K + '.part', 'config.json', '{')), 1, /back/],
    'done, the folder of before half deleted': [() => (copyOf(D, 2), put(R, 'native/guest.json', 'made-up-secret')), 2, null],
    'settings in use and a copy of before': [() => (settings(D, 2), copyOf(K, 1)), 2, null],
    'half put back': [() => (copyOf(K, 2), put(D, 'usage.json', '{"film":2}'), put(D, 'native/profile.json.tmp', '{')), 2, /back/],
    'a folder without settings': [
      () => (settings(K, 2), pictures(K), seal(K), put(D, 'source', 'x')),
      2,
      /back/,
      () => fs.readdirSync(path.join(D, 'native/pictures')).length === 2,
    ],
    'a folder without settings, the copy and the folder of before': [() => (orig(R, 2), keepFrom(R, K), put(D, 'source', 'x')), 2, /back/],
    'the folder of before half deleted by a version without seals': [
      () => (settings(D, 2), put(R, 'vpn/a.conf', 'made-up-secret')),
      2,
      null,
    ],
    'a damaged file in use, and a good one in the copy': [
      () => (settings(K, 1), put(K, 'native/actions.json', '[1]'), seal(K), settings(D, 2), put(D, 'native/actions.json', '[')),
      2,
      /actions\.json could not be read/,
      () => read(D, 'native/actions.json') === '[1]' && read(D, 'native/actions.json.damaged') === '[',
    ],
    'a file that only the copy has': [
      () => (settings(K, 1), put(K, 'native/actions.json', '[1]'), seal(K), settings(D, 2)),
      2,
      /actions\.json was missing/,
      () => read(D, 'native/actions.json') === '[1]',
    ],
    'pictures and copies that only the copy has': [
      () => (settings(K, 1), pictures(K), seal(K), settings(D, 2)),
      2,
      /native\/pictures was missing/,
      () =>
        fs.readdirSync(path.join(D, 'native/pictures')).join() === 'a.jpg,b.jpg' &&
        fs.readdirSync(path.join(D, 'native/copies')).length === 1,
    ],
    'all of native/ only in the copy': [
      () => (settings(K, 2), pictures(K), seal(K), settings(D, 2), rm(D + '/native')),
      2,
      /native\/pictures was missing/,
      () => fs.readdirSync(path.join(D, 'native/pictures')).length === 2,
    ],
    'pictures and copies the person deleted since': [
      () => (
        settings(K, 1),
        pictures(K),
        seal(K),
        settings(D, 2),
        pictures(D),
        rm(D + '/native/pictures/a.jpg', D + '/native/copies/1777809600000.json')
      ),
      2,
      null,
      () => fs.readdirSync(path.join(D, 'native/pictures')).join() === 'b.jpg' && !fs.readdirSync(path.join(D, 'native/copies')).length,
    ],
    'a damaged config.json, and all the rest only in the copy': [
      () => (settings(K, 2), pictures(K), seal(K), put(D, 'config.json', '{"dock": ["fi')),
      2,
      /config\.json could not be read/,
      () => read(D, 'config.json.damaged') === '{"dock": ["fi' && fs.readdirSync(path.join(D, 'native/pictures')).length === 2,
    ],
    'a damaged config.json, and a picture missing from its folder': [
      () => (
        settings(K, 2),
        pictures(K),
        seal(K),
        settings(D, 2),
        pictures(D),
        put(D, 'config.json', '{"dock": ["fi'),
        rm(D + '/native/pictures/a.jpg')
      ),
      2,
      /a\.jpg was missing, and other settings too.*config\.json could not be read/,
      () => read(D, 'native/pictures/a.jpg') === 'xa.jpg',
    ],
    'a damaged layout, and the good one in the copy': [
      () => (settings(K, 2), seal(K), settings(D, 2), put(D, 'native/profile.json', '{')),
      2,
      /profile\.json could not be read/,
      () => read(D, 'native/profile.json.damaged') === '{',
    ],
    'a damaged saved layout beside good settings': [
      () => (settings(K, 1), pictures(K), seal(K), settings(D, 2), pictures(D), put(D, 'native/copies/1777809600000.json', '{')),
      2,
      /1777809600000\.json could not be read/,
      () => read(D, 'native/copies/1777809600000.json') === '{}' && read(D, 'native/copies/1777809600000.json.damaged') === '{',
    ],
    'only a copy of a version without seals': [() => settings(K, 2), 2, /back/],
    'that copy and a folder without settings': [() => (settings(K, 2), put(D, 'source', 'x')), 2, /back/],
    'that copy and a damaged config.json': [() => (settings(K, 2), put(D, 'config.json', '')), 2, /could not be read/],
    'that copy, older, beside settings in use': [() => (settings(K, 1), settings(D, 2)), 2, null],
    'only cytv-keep': [() => orig(E, 2), 2, /back/],
    'cytv-keep half moved back': [
      () => (orig(E, 2), fs.mkdirSync(D), fs.renameSync(path.join(E, 'config.json'), path.join(D, 'config.json'))),
      2,
      /was missing/,
    ],
    'cytv-keep with nothing to keep': [() => (copyOf(K, 2), put(E, 'native/guest.json', 'made-up-secret')), 2, /back/],
  };
  const read = (d, f) => (fs.existsSync(path.join(d, f)) ? fs.readFileSync(path.join(d, f), 'utf8') : 'missing');
  const condition = dir => {
    try {
      return !!JSON.parse(read(dir, 'config.json'));
    } catch (_) {
      return false;
    }
  };
  const pictures = dir => {
    for (const n of ['a.jpg', 'b.jpg']) put(dir, 'native/pictures/' + n, 'x' + n);
    put(dir, 'native/copies/1777809600000.json', '{}');
  };
  // what is in the folder becomes a sealed copy
  const seal = dir => (keep(dir), rm(dir), fs.renameSync(dir + '.keep', dir));
  const keepFrom = (dir, to) => {
    keep(dir);
    fs.renameSync(dir + '.keep', to);
  };
  const beside = () =>
    fs
      .readdirSync(box)
      .filter(n => n !== 'cleanyourtv')
      .join();
  const clear = () => (rm(box), fs.mkdirSync(box));
  for (const name of Object.keys(S)) {
    const [set, want, says, also] = S[name];
    const start = () => (clear(), set());
    start();
    // the config.json in use can have the choice of a VPN in it
    const used = condition(D);
    let r = during(() => recover(D), 0, '');
    const text = String(r.value);
    const good =
      !r.error &&
      generation(D) === want &&
      !beside() &&
      (says ? says.test(text) : !text) &&
      (!want || !fs.existsSync(path.join(D, SEAL))) &&
      (!also || also());
    const result = JSON.stringify(fs.existsSync(D) ? tree(D) : {});
    const twice = during(() => recover(D), 0, '');
    const quiet = !twice.error && !twice.value.length && JSON.stringify(fs.existsSync(D) ? tree(D) : {}) === result;
    // the disk or the power at every change of it: the settings are there somewhere, and the next setup gets to the same end
    wrong = [];
    const all = everywhere(
      start,
      () => recover(D),
      (r, at, how) => {
        const step = at + ' ' + how + ' ' + r.changes[at - 1].split(box).join('');
        if (want && !name.includes('half moved') && ![D, K, K + '.old', K + '.part', K + '.new', R, E].some(d => generation(d) === want))
          wrong.push('lost, ' + step);
        const next = during(() => recover(D), 0, '');
        if (next.error || generation(D) !== want || beside() || JSON.stringify(fs.existsSync(D) ? tree(D) : {}) !== result)
          wrong.push('the next one, ' + step + ' ' + (next.error || beside()));
      }
    );
    const priv = want ? secret(used ? 'made-up-secret' : 'made-up') : '';
    ok(
      good && quiet && !wrong.length && !priv,
      'a setup finds ' + name + ' (' + all.n + ' faults) ' + (r.error || '') + text + priv + wrong.slice(0, 3)
    );
  }

  // where it cannot know, nothing is deleted
  const uncertain = {
    'two copies with the same number': [() => (copyOf(K, 2), rm(K + '.x'), copyOf(K + '.x', 1), again2()), /neither is the newer/],
    'a copy that is not whole, alone': [() => (copyOf(K, 2), fs.unlinkSync(path.join(K, 'usage.json'))), /cannot be read/],
    'a folder of before with a damaged config.json': [() => (orig(R, 2), put(R, 'config.json', '{"dock"')), /cannot be read/],
    'half put back, and different': [() => (copyOf(K, 2), put(D, 'usage.json', '{"film":9}')), /differs/],
  };
  const again2 = () => {
    // the same number, other settings
    const seal = JSON.parse(fs.readFileSync(path.join(K + '.x', SEAL), 'utf8'));
    seal.generation = sealed(K).generation;
    fs.writeFileSync(path.join(K + '.x', SEAL), JSON.stringify(seal));
    fs.renameSync(K + '.x', K + '.old');
  };
  for (const name of Object.keys(uncertain)) {
    clear();
    uncertain[name][0]();
    const was = JSON.stringify(tree(box));
    const r = during(() => recover(D), 0, '');
    ok(
      r.error && uncertain[name][1].test(r.error.message) && JSON.stringify(tree(box)) === was,
      'a setup stops at ' + name + ': ' + (r.error && r.error.message.split(box).join(''))
    );
  }

  // what is in use wins, and other settings beside it stay and are named
  clear();
  settings(D, 2);
  orig(R, 1);
  let r2 = during(() => recover(D), 0, '');
  ok(
    !r2.error && generation(D) === 2 && generation(R) === 1 && /can have other settings/.test(r2.value),
    'a folder of before with other settings stays, and is named'
  );
  clear();
  settings(D, 2);
  orig(E, 1);
  r2 = during(() => recover(D), 0, '');
  ok(
    !r2.error && generation(D) === 2 && generation(E) === 1 && /can have other/.test(r2.value),
    'so does cytv-keep, when a setup started new without it'
  );
  // the folder of before stays also after a power cut, when it has something newer than the copy
  wrong = [];
  const newer = everywhere(
    () => (clear(), copyOf(K, 2), put(R, 'native/actions.json', '[2]')),
    () => recover(D),
    (r, at, how) => {
      const next = during(() => recover(D), 0, '');
      if (next.error || generation(D) !== 2 || read(R, 'native/actions.json') !== '[2]' || !/can have other/.test(next.value))
        wrong.push(at + how);
    }
  );
  ok(newer.n > 10 && !wrong.length, 'and a power cut changes nothing about that ' + wrong);

  // a removal of a folder that never had a config.json, and the power goes: the folder in place is whole
  wrong = [];
  everywhere(
    () => (fresh(), fs.unlinkSync(path.join(D, 'config.json')), put(D, 'vpn/a.conf', 'made-up-secret'), keep(D)),
    () => finish(D),
    (r, at, how) => {
      const next = during(() => recover(D), 0, '');
      const back = fs.existsSync(path.join(D, 'uninstall.sh')); // nothing was moved yet, and D is not in use without a config.json
      if (next.error || (!back && (beside() || secret('made-up'))) || read(D, 'usage.json') !== '{"film":1}')
        wrong.push(at + how + next.error);
    }
  );
  ok(!wrong.length, 'settings without a config.json are settings too ' + wrong.slice(0, 3));

  // a disk that does not let go of a file: the setup goes on, and says it
  const stuck = (fn, which) => {
    const real = fs.unlinkSync;
    fs.unlinkSync = function (f) {
      if (which.test(f)) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return real.apply(fs, arguments);
    };
    try {
      return during(fn, 0, '');
    } finally {
      fs.unlinkSync = real;
    }
  };
  const half = () => (clear(), copyOf(D, 2), orig(R, 2), put(R, 'vpn/a.conf', 'made-up-secret'));
  half();
  let r3 = stuck(() => recover(D), /(a\.conf|usage\.json)$/);
  ok(
    !r3.error && generation(D) === 2 && /could not be deleted/.test(r3.value),
    'what cannot be deleted does not stop a setup: ' + String(r3.value).split(box).join('')
  );
  put(D, 'usage.json', '{"film":3}');
  r3 = during(() => recover(D), 0, '');
  ok(!r3.error && !beside() && !r3.value.length, 'and goes with the next one, also when the settings changed since');
  ready();
  r3 = stuck(() => finish(D), /(a\.conf|\.kept\.json)$/);
  ok(!r3.error && !beside() && generation(D) === 2, 'a seal that stays is not a folder that stays');
  ready();
  put(D, 'vpn/a.conf', 'made-up-secret');
  r3 = stuck(() => finish(D), /(a\.conf|\.kept\.json)$/);
  ok(r3.error && r3.error.kept && r3.error.message === R && read(R, 'vpn/a.conf') === 'made-up-secret', 'a folder that stays is named');

  // a disk that cannot read is not a copy that is not there
  const blind = fn => {
    const real = fs.readFileSync;
    fs.readFileSync = function (f) {
      if (f === path.join(K, 'usage.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return real.apply(fs, arguments);
    };
    try {
      return during(fn, 0, '');
    } finally {
      fs.readFileSync = real;
    }
  };
  clear();
  copyOf(K, 2);
  copyOf(K + '.old', 1);
  let all4 = JSON.stringify(tree(box));
  r3 = blind(() => recover(D));
  ok(
    r3.error && r3.error.path === path.join(K, 'usage.json') && JSON.stringify(tree(box)) === all4,
    'an older copy is not taken for it, and the file is named'
  );
  settings(D, 2);
  r3 = blind(() => recover(D));
  ok(!r3.error && sealed(K) && /can have other/.test(r3.value), 'beside settings in use it stays, and the setup goes on');

  // the same for every way of looking at the only copy that has the layout: once it fails, the next setup puts it back
  wrong = [];
  let looks = 0;
  for (const call of ['lstatSync', 'readdirSync', 'readFileSync'])
    for (const at of ['', SEAL, 'native', 'native/profile.json', 'usage.json'])
      for (const code of ['EIO', 'EACCES'])
        for (let nth = 1; nth < 4; nth++) {
          clear();
          copyOf(K, 2);
          settings(D, 2);
          fs.unlinkSync(path.join(D, 'native/profile.json'));
          const real = fs[call];
          let n = 0;
          fs[call] = function (f) {
            if (f === path.join(K, at) && ++n === nth) throw Object.assign(new Error(code), { code });
            return real.apply(fs, arguments);
          };
          let first;
          try {
            first = during(() => recover(D), 0, '');
          } finally {
            fs[call] = real;
          }
          if (n < nth) continue;
          looks++;
          const step = [call, at, code, nth].join(' ');
          const has = [D, K].some(d => read(d, 'native/profile.json') !== 'missing');
          if (!has || (!first.error && !/profile\.json|can have other/.test(first.value))) wrong.push('lost or not said, ' + step);
          const next = during(() => recover(D), 0, '');
          if (next.error || generation(D) !== 2 || beside()) wrong.push('the next one, ' + step);
        }
  ok(looks > 20 && !wrong.length, looks + ' failed looks at the only copy lose nothing ' + wrong.slice(0, 3));

  // two setups fail one after the other, each anywhere, and the third one gets there
  wrong = [];
  let pairs = 0;
  const hurt = S['a damaged config.json, and a picture missing from its folder'];
  const begin = () => (clear(), hurt[0]());
  begin();
  const steps = during(() => recover(D), 0, '').changes.length;
  for (let one = 1; one <= steps; one++)
    for (let two = 1; two <= steps; two++) {
      begin();
      during(() => recover(D), one, 'error');
      const second = during(() => recover(D), two, 'error');
      if (second.changes.length < two) break;
      pairs++;
      if (![D, K].some(d => read(d, 'native/pictures/a.jpg') === 'xa.jpg')) wrong.push('lost, ' + one + ' ' + two);
      const third = during(() => recover(D), 0, '');
      if (third.error || generation(D) !== 2 || beside() || !hurt[3]()) wrong.push('the third, ' + one + ' ' + two + ' ' + third.error);
    }
  ok(pairs > 100 && !wrong.length, pairs + ' times two setups in a row fail, and the third puts all back ' + wrong.slice(0, 3));

  // not a file, or not ours
  clear();
  settings(D, 2);
  fs.renameSync(path.join(D, 'config.json'), path.join(box, 'elsewhere'));
  fs.symlinkSync(path.join(box, 'elsewhere'), path.join(D, 'config.json'));
  all4 = JSON.stringify(tree(box));
  r3 = during(() => recover(D), 0, '');
  ok(
    r3.error && /config\.json is a link/.test(r3.error.message) && JSON.stringify(tree(box)) === all4,
    'a linked config.json is not taken for a damaged one'
  );
  clear();
  copyOf(K, 2);
  const uid = process.getuid;
  process.getuid = () => uid() + 1;
  r3 = during(() => recover(D), 0, '');
  process.getuid = uid;
  ok(r3.error && !fs.existsSync(D) && fs.existsSync(K), 'nor a folder that another app could have put there');

  // a damaged config.json
  clear();
  settings(D, 2);
  put(D, 'config.json', '{"dock": ["fi');
  copyOf(K, 1);
  r2 = during(() => recover(D), 0, '');
  ok(
    !r2.error &&
      read(D, 'config.json.damaged') === '{"dock": ["fi' &&
      JSON.parse(read(D, 'config.json')).generation === 1 &&
      JSON.parse(read(D, 'usage.json')).film === 2 &&
      !beside(),
    'a damaged config.json stays beside the kept one, and the rest in use is not turned back'
  );
  wrong = [];
  everywhere(
    () => (clear(), settings(D, 2), put(D, 'config.json', '{"dock": ["fi')),
    () => recover(D),
    (r, at, how) => {
      const has = ['config.json', 'config.json.damaged'].some(f => fs.existsSync(path.join(D, f)) && read(D, f) === '{"dock": ["fi');
      const next = during(() => recover(D), 0, '');
      if (!has || next.error || read(D, 'config.json.damaged') !== '{"dock": ["fi' || fs.existsSync(path.join(D, 'config.json.damaged-2')))
        wrong.push(at + how);
    }
  );
  ok(!wrong.length, 'without a copy a setup starts new, and the damaged one is never written over ' + wrong);
});
