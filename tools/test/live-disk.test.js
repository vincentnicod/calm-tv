// Live TV (live.js) while the disk refuses, or the service ends at any moment: a reset, another address and a start, each followed by processes
// that know only what is on the disk (live-visit.js). Made-up addresses on this computer only.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { ok, tmp, serve, req, run } = require('./lib');
const live = req('live');

/** One process: what it answered, or null when it was killed. */
const visitIn = (dir, o) =>
  new Promise(done => {
    const args = process.execArgv.concat(path.join(__dirname, 'live-visit.js'), JSON.stringify(Object.assign({ dir }, o)));
    const p = cp.spawn(process.execPath, args);
    let text = '',
      error = '';
    p.stdout.on('data', d => (text += d));
    p.stderr.on('data', d => (error += d));
    p.on('close', (code, signal) => {
      if (signal === 'SIGKILL') return done(null);
      try {
        done(JSON.parse(text));
      } catch (_) {
        done({ out: [], said: [], used: [], changes: 0, broken: code + ' ' + error.slice(0, 300) });
      }
    });
  });
const LOOK = [
  ['GET', '/api/live/status'],
  ['GET', '/api/live/channels'],
  ['GET', '/api/live/epg?ids=a'],
  ['GET', '/api/live/state'],
  ['board'],
];
/** What a viewer finds, from the last answers of a visit that ended with LOOK. */
const seen = r => {
  const [s, c, g, st, b] = r.out.slice(-LOOK.length);
  if (!b) return { broken: r.broken || 'no answer' };
  return {
    on: s.j.configured,
    error: s.j.error,
    channels: c.j.channels.map(x => x[2]).join(),
    guide: Object.keys(g.j).length,
    fav: (st.j.fav || []).join(),
    recent: (st.j.recent || []).join(),
    board: b.data ? b.data.channels.map(x => x.name).join() : b.missing ? 'none' : b.error ? 'error' : 'waits',
  };
};
/** The folder of one TV. Each case has its own, so that several can be tried at once. */
let made = 0;
const place = () => {
  const dir = path.join(tmp, 'provider' + ++made);
  fs.mkdirSync(dir);
  const files = () => fs.readdirSync(dir).sort(),
    visit = o => visitIn(dir, o);
  return {
    visit,
    look: async () => seen(await visit({ steps: [['start']].concat(LOOK) })),
    names: () => files().join(),
    all: () =>
      files()
        .map(f => fs.readFileSync(path.join(dir, f), 'utf8'))
        .join('\n'),
    put(list) {
      files().forEach(f => fs.unlinkSync(path.join(dir, f)));
      Object.keys(list).forEach(f => fs.writeFileSync(path.join(dir, f), list[f]));
    },
  };
};
const together = async (list, fn) => {
  const rest = list.slice(),
    one = async () => {
      while (rest.length) await fn(rest.shift());
    };
  await Promise.all([one(), one(), one(), one(), one(), one()]);
};

run(async () => {
  // no provider answers here: what is shown is what was kept
  let asked = 0;
  const M3U = '#EXTM3U\n' + ['One', 'Two'].map(n => '#EXTINF:-1,' + n + '\nhttp://127.0.0.1:1/' + n).join('\n');
  const s = await serve((q, r) => {
    if (/slow/.test(String(q.url))) return; // it never comes
    if (/good/.test(String(q.url))) return void r.end(M3U);
    asked++;
    r.statusCode = 503;
    r.end();
  });
  const A = { playlistUrl: s.url + '/a.m3u?key=made-up', epgUrl: s.url + '/a.xml?key=made-up' },
    B = { playlistUrl: s.url + '/b.m3u?key=made-up', epgUrl: '' };
  const key = '0123456789',
    recent = '1234567890',
    now = Date.now();
  const kept = (a, more) => ({
    'settings.json': JSON.stringify(a),
    'playlist.json': JSON.stringify({
      v: 2,
      of: live.ownerOf(a),
      groups: [],
      channels: [{ num: 1, key, id: 'a', name: 'Old', url: 'http://made-up:key@127.0.0.1:1/old' }],
      fetchedAt: now,
    }),
    'epg.json': JSON.stringify({
      v: 4,
      of: live.ownerOf(a),
      count: 1,
      byId: { a: [[Math.floor(now / 1000) - 60, Math.floor(now / 1000) + 3600, 'Now', '']] },
      map: {},
      fetchedAt: now,
    }),
    'state.json': JSON.stringify({ fav: [key], recent: [recent], failed: {} }),
    ...more,
  });
  const { put, names, all, visit, look } = place();
  const isAll = v => v.on && !v.error && v.channels === 'Old' && v.guide === 1 && v.fav === key && v.recent === recent && v.board === 'Old',
    isNone = v => v.on === false && !v.channels && !v.guide && !v.fav && !v.recent && v.board === 'none';
  const text = JSON.stringify,
    RESET = ['POST', '/api/live/reset'];
  let r, v;

  put(kept(A));
  v = await look();
  ok(isAll(v), 'a start finds the channels, the guide, the favourites and what was watched ' + text(v));

  // ---- a reset, and another address. Before the change that decides, everything is as it was; after it, nothing of A is there again
  const isB = v => v.on && !v.channels && !v.guide && v.fav === key && v.recent === recent && !v.board;
  const TO_B = ['POST', '/api/live/settings', B],
    waiting = '2345678901', // watched just now, and not on the disk yet
    WATCH = ['POST', '/api/live/state', { op: 'recent', key: waiting }],
    PRIVATE = /a\.m3u|key@/;
  for (const [what, step, done] of /** @type {Array<[string, any, (v: any) => boolean]>} */ ([
    ['reset', RESET, isNone],
    ['another provider', TO_B, isB],
  ])) {
    put(kept(A));
    r = await visit({ steps: [step].concat(LOOK) });
    const total = r.changes,
      used = r.used,
      wrong = [];
    v = await look();
    ok(r.out[0].code === 200 && done(seen(r)) && done(v), what + ': done, and also after a start ' + text(v));
    ok(
      names() === (what === 'reset' ? '' : 'settings.json,state.json') && !PRIVATE.test(all()),
      what + ': nothing private of A is on the disk (' + names() + ')'
    );

    // the service is killed at each change of the disk
    const cuts = [],
      order = [];
    for (let cut = 1; cut <= total; cut++) cuts.push([cut, false], [cut, true]);
    await together(cuts, async ([cut, after]) => {
      const p = place(),
        where = (after ? 'after ' : 'before ') + cut + '/' + total + ' ';
      p.put(kept(A));
      if (await p.visit({ cut, after, steps: [step] })) wrong.push(where + 'was not cut');
      // two starts: the second one finds what the first one left
      const one = await p.look(),
        files = p.names(),
        two = await p.look();
      const is = isAll(one) ? 'all' : done(one) ? 'none' : 'half';
      order[cut * 2 + (after ? 1 : 0)] = is;
      if (is === 'half' || text(one) !== text(two)) wrong.push(where + text(one) + ' ' + text(two));
      if (/tmp/.test(files) || (is === 'none' && PRIVATE.test(p.all()))) wrong.push(where + files);
      const x = await p.visit({ steps: [step].concat(LOOK) });
      if (x.out[0].code !== 200 || !done(seen(x))) wrong.push(where + 'and then ' + text(x.out[0]));
    });
    const line = order.filter(Boolean).join(' ');
    ok(
      total > 4 && /^(all )+(none ?)+$/.test(line) && !wrong.length,
      what + ': cut at each of ' + total + ' changes, one of them decides: ' + line + ' ' + wrong.slice(0, 2)
    );

    // the disk refuses one of them, once or for good, or says so although it was done; then the service ends at once
    wrong.length = 0;
    let undecided = 0,
      decided = 0,
      told = '';
    const cases = [];
    for (const u of used)
      for (const times of [1, -1])
        for (const after of /^open/.test(u) ? [false] : [false, true]) cases.push(u.split(' ').concat(/** @type {any} */ ([times, after])));
    await together(cases, async ([op, file, times, after]) => {
      const p = place(),
        where = [op, file, times, after].join(' ') + ' ';
      p.put(kept(A));
      let x = await p.visit({ faults: [{ op, file, times, after }], steps: [WATCH, step].concat(LOOK) });
      const answer = x.out[1] || { j: {} },
        then = seen(x),
        next = await p.look();
      told += text(answer) + text(x.said) + then.error;
      // what waited is not on the disk yet: this service has it, the next one has what was
      const both = waiting + ',' + recent;
      if (answer.code !== 200 && then.on && then.channels === 'Old' && then.fav === key && then.recent === both) {
        undecided++;
        if (!isAll(next) || !/could not .* again/.test(then.error)) wrong.push(where + text(then) + text(next));
      } else {
        decided++;
        const gone = what === 'reset' ? then.on === false && !then.fav && !then.recent : then.on && then.recent === both;
        if (!gone || then.channels || !done(next)) wrong.push(where + answer.code + text(then) + text(next));
        if (answer.code !== 200 && (what !== 'reset' || !/removed, but/.test(then.error))) wrong.push(where + then.error);
      }
      // the same service, once the disk works again
      p.put(kept(A));
      x = await p.visit({ faults: [{ op, file, times: 1, after }], steps: [step, step].concat(LOOK) });
      const last = await p.look();
      if (x.out[1].code !== 200 || !done(seen(x)) || !done(last))
        wrong.push(where + 'again ' + text(x.out[1]) + text(seen(x)) + text(last));
    });
    ok(
      undecided > 4 && decided > 4 && !wrong.length,
      what +
        ': refused before it was decided (' +
        undecided +
        ') or after (' +
        decided +
        '), never half of it (' +
        wrong.length +
        ': ' +
        wrong.slice(0, 2) +
        ')'
    );
    ok(!/http|key=|key@|127\.0/.test(told) && /made-up/.test(text(A)), what + ': no address in what it says');
  }

  // what waits to be written when the reset comes is not written after it
  put(kept(A));
  r = await visit({ steps: [WATCH, RESET, ['wait', 1300]].concat(LOOK) });
  ok(isNone(seen(r)) && names() === '', 'no late write brings anything back (' + names() + ')');

  // a disk without room for one more file: the guide makes room. Without that room too, nothing but the guide has to be loaded again
  for (const [what, step, done] of /** @type {Array<[string, any, (v: any) => boolean]>} */ ([
    ['reset', RESET, isNone],
    ['another provider', TO_B, isB],
  ])) {
    const full = times => [{ op: 'writeFileSync', file: 'settings.json.tmp', code: 'ENOSPC', times }];
    put(kept(A));
    r = await visit({ faults: full(1), steps: [step].concat(LOOK) });
    ok(r.out[0].code === 200 && done(seen(r)) && done(await look()), what + ' on a full disk ' + text(r.out[0]));
    put(kept(A));
    r = await visit({ faults: full(undefined), steps: [step].concat(LOOK) });
    v = await look();
    ok(
      r.out[0].code === 500 && seen(r).fav === key && isAll(Object.assign(v, { guide: 1 })),
      what + ' that stays full: the playlist and favourites stay ' + text(v)
    );
  }

  // files that cannot be deleted after the reset: they are nobody's, the next address waits for them, and they go when the disk lets us
  put(kept(A));
  r = await visit({ faults: [{ op: 'unlinkSync', file: 'state.json' }], steps: [RESET, TO_B].concat(LOOK) });
  v = seen(r);
  ok(
    r.out[0].code === 500 && r.out[1].code === 500 && v.on === false && !v.fav,
    'the favourites cannot be deleted: another provider does not get them ' + text(v)
  );
  v = await look();
  ok(isNone(v) && names() === '', 'the next start deletes them (' + names() + ')');
  put(kept(A));
  r = await visit({ faults: [{ op: 'unlinkSync', file: 'playlist.json', times: 2 }], steps: [RESET, ['wait', 7000]].concat(LOOK) });
  ok(r.out[0].code === 500 && !seen(r).error && names() === '', 'without a start it tries again by itself (' + names() + ')');

  // ---- review 7, 2: settings.json cannot be removed, and the service ends at once
  put(kept(A));
  r = await visit({ faults: [{ op: 'unlinkSync', file: 'settings.json' }], steps: [RESET].concat(LOOK) });
  v = await look();
  ok(
    r.out[0].code === 200 ? isNone(seen(r)) && isNone(v) : isAll(seen(r)) && isAll(v),
    'a reset that failed has lost nothing, also after a start: ' + r.out[0].code + ' ' + text(v)
  );

  // ---- a file that cannot be read at the moment is not a missing one
  const START = [['start']].concat(LOOK),
    whole = list => list === 'epg.json,playlist.json,settings.json,state.json',
    unread = (file, times, code) => [{ op: 'readFileSync', file, times, code }];
  const HOLDS = 'the TV cannot read the saved playlist at the moment, it tries again';
  const isHeld = v => v.on && v.error === HOLDS && !v.channels && !v.guide && v.board !== 'none' && v.board !== 'Old';
  asked = 0;
  for (const code of ['EIO', 'EMFILE', 'EACCES']) {
    // once at the start of the program: "start" reads it again
    put(kept(A));
    r = await visit({ faults: unread('settings.json', 1, code), steps: START });
    v = seen(r);
    ok(isAll(v) && r.refused === 1, code + ' once: everything is there ' + text(v));
    // for good: it is said, nothing is shown, and nothing is deleted or downloaded
    r = await visit({ faults: unread('settings.json', undefined, code), steps: START });
    v = seen(r);
    ok(isHeld(v) && whole(names()) && isAll(await look()), code + ' for good: it says so and keeps everything ' + text(v));
    ok(!/http|key=|key@|127\.0/.test(text(r)), code + ': no address in what it says');
  }
  put(kept(A));
  r = await visit({ faults: unread('settings.json', 3), steps: START.concat([['wait', 1100]], LOOK, [['wait', 1100]], LOOK) });
  v = seen(r);
  ok(isAll(v), 'the viewer waits, and the same service finds it, without a new setup ' + text(v));
  // nobody asks: a few times, further and further apart
  r = await visit({ faults: unread('settings.json'), steps: [['start'], ['wait', 7000]] });
  ok(
    r.refused >= 4 && r.refused <= 5 && r.said.length === 1,
    'when nobody asks it tries seldom, and writes one line (' + r.refused + ', ' + r.said + ')'
  );
  r = await visit({ faults: unread('settings.json', 3), steps: [['start'], ['wait', 7000]].concat(LOOK) });
  ok(isAll(seen(r)) && r.refused === 3, 'and finds it by itself (' + r.refused + ')');
  // the other files, each alone
  for (const file of ['playlist.json', 'epg.json', 'state.json']) {
    put(kept(A));
    r = await visit({ faults: unread(file), steps: [['start'], ['GET', '/api/live/status'], ['board']] });
    ok(
      whole(names()) && r.out[0].j.configured && isAll(await look()),
      file + ' cannot be read: it is not deleted, and is there at the next start'
    );
  }
  put(kept(A));
  r = await visit({ faults: unread('epg.json', 2), steps: START.concat([['wait', 1100]], LOOK) });
  ok(seen(r).guide === 1 && seen(r).channels === 'Old', 'the guide comes when it can be read');
  // the favourites, and what the viewer does with them meanwhile
  put(kept(A));
  r = await visit({ faults: unread('state.json', 1), steps: START });
  ok(isAll(seen(r)), 'the favourites are read again ' + text(seen(r)));
  put(kept(A));
  r = await visit({
    faults: unread('state.json', 3),
    steps: [
      ['start'],
      ['POST', '/api/live/state', { op: 'fav', key }],
      ['POST', '/api/live/state', { op: 'fav', key: waiting, on: true }],
      ['POST', '/api/live/state', { op: 'clear' }],
      ['wait', 2300],
    ].concat(LOOK),
  });
  v = seen(r);
  ok(v.fav === waiting && !v.recent, 'a favourite that was removed before they could be read stays removed ' + text(v));
  v = await look();
  ok(v.fav === waiting && !v.recent, 'also after a start');
  ok(asked === 0, 'the provider was not asked for any of it (' + asked + ')');

  // what the viewer decides meanwhile counts
  put(kept(A));
  r = await visit({ faults: unread('settings.json'), steps: [['start'], RESET].concat(LOOK) });
  ok(isNone(seen(r)) && names() === '' && isNone(await look()), 'a reset ' + text(seen(r)));
  put(kept(A));
  r = await visit({ faults: unread('settings.json', 2), steps: [['start'], ['wait', 1100], TO_B].concat(LOOK) });
  ok(
    isB(Object.assign(seen(r), { error: '' })) && !PRIVATE.test(all()) && isB(Object.assign(await look(), { error: '' })),
    'another provider ' + text(seen(r))
  );
  // files of another provider, or of the versions that did not mark them
  for (const [name, list] of [
    ['of another provider', Object.assign(kept(A), { 'settings.json': text(B) })],
    [
      'without a mark',
      Object.assign(kept(A), {
        'playlist.json': kept(A)['playlist.json'].replace(/"of":"\w+",/, ''),
        'epg.json': kept(A)['epg.json'].replace(/"of":"\w+",/, ''),
      }),
    ],
  ]) {
    put(list);
    r = await visit({ faults: unread('settings.json', 2), steps: START.concat([['wait', 1100]], LOOK) });
    const one = seen({ out: r.out.slice(0, LOOK.length) }),
      two = seen(r);
    ok(
      isHeld(one) && two.on && !two.channels && !two.guide && two.board !== 'Old' && two.fav === key,
      'channels ' + name + ' are not shown before and after ' + text(two)
    );
    ok(names() === 'settings.json,state.json', 'and go once it is known whose they are (' + names() + ')');
  }
  // a reset that was decided, and the word for it cannot be read at first
  put(Object.assign(kept(A), { 'settings.json': '{"removed":true}' }));
  r = await visit({ faults: unread('settings.json', 2), steps: START.concat([['wait', 1100]], LOOK) });
  ok(isNone(seen(r)) && names() === '', 'a reset that was cut off goes on once it can be read ' + text(seen(r)));
  // until then nobody gets what belongs to it, and no other playlist takes its place. Each case has a folder of its own, all at once
  const SET = a => ['POST', '/api/live/settings', a],
    STATE = ['GET', '/api/live/state'],
    gone = Object.assign(kept(A), { 'settings.json': '{"removed":true}' }),
    clean = async (what, dir) => {
      for (const n of ['one start later', 'two starts later']) {
        const v = await dir.look();
        ok(v.on && !v.fav && !v.recent && v.board !== 'Old' && !v.channels, what + ', ' + n + ': nothing of the one before ' + text(v));
      }
    },
    late = '9876543210',
    ops = [
      { op: 'recent', key: late },
      { op: 'fav', key: late, on: true },
      { op: 'failed', key: late, on: true },
      { op: 'fav', key: late },
      { op: 'clear' },
    ],
    hold = ops.map(b => ['hold', '/api/live/state', b]),
    send = ops.map(b => ['POST', '/api/live/state', b]);
  // a request that comes too late: its body arrives, or it is sent, after the reset
  const lates = [
    ['a body after the reset', [['start'], ...hold, RESET, ['release']]],
    ['a request after the reset', [['start'], RESET, ...send]],
    ['a write that waited, and two resets', [['start'], ...hold, send[0], RESET, ['release'], RESET, ...send]],
  ].map(([what, steps]) => async d => {
    d.put(kept(A));
    const r = await d.visit({ steps: [...steps, ['wait', 1200], STATE, ['names']] }),
      [st, files] = r.out.slice(-2);
    ok(!files && !/\d{10}/.test(text(st.j)) && d.names() === '', what + ': nothing is made again (' + files + ') ' + text(st.j));
    ok(r.out.filter(x => x.code === 409).length >= 3 && r.out.every(x => !x.code || x.code < 500), what + ': and the page hears it');
  });
  await together(
    [
      ...lates,
      async d => {
        d.put(gone);
        const r = await d.visit({
          faults: unread('settings.json'),
          steps: [['start'], STATE, SET(B), STATE, ['POST', '/api/live/state', { op: 'recent', key }], ['wait', 1200], ['names']],
        });
        ok(
          r.out[0].code === 503 && !r.out[0].j.fav && !r.out[2].j.fav && !new RegExp(key + '|' + recent).test(text(r.out)),
          'an unread word for a reset: what was watched is not given out ' + text(r.out[0])
        );
        ok(
          r.out[1].code === 500 && /try again/.test(r.out[1].j.error) && !/key=/.test(text(r)),
          'and another address waits: ' + r.out[1].j.error
        );
        ok(whole(r.out[4]) && JSON.parse(d.all().split('\n').pop()).recent.join() === recent, 'nothing is written meanwhile ' + r.out[4]);
      },
      async d => {
        d.put(gone);
        const r = await d.visit({ faults: unread('settings.json', 2), steps: [['start'], ['wait', 1100], SET(B), STATE] });
        ok(
          r.out[0].code === 200 && !r.out[1].j.fav.length && !r.out[1].j.recent.length,
          'once it can be read, the reset is finished and the other address is taken'
        );
        await clean('a reset, then another address', d);
      },
      // the form on the phone
      async d => {
        d.put(gone);
        const r = await d.visit({
          faults: unread('settings.json', 4),
          steps: [['start'], ['pairing', B], STATE, ['wait', 1100], ['pairing', B], STATE, ['GET', '/api/live/status']],
        });
        ok(/try again/.test(r.out[0]) && !/key=|EIO|made-up/.test(r.out[0]), 'the page on the phone says so too: ' + r.out[0]);
        ok(
          /Saved/.test(r.out[2]) && !r.out[3].j.fav.length && !r.out[4].j.error,
          'and saves it later, without what was before: ' + r.out[2]
        );
        await clean('a reset, then another address from the phone', d);
      },
      // it can never be read again: removing is the way out
      async d => {
        d.put(gone);
        const r = await d.visit({ faults: unread('settings.json'), steps: [['start'], RESET, SET(B), STATE] });
        ok(
          r.out[0].code === 200 && r.out[1].code === 200 && !r.out[2].j.fav.length,
          'one that stays unreadable can be removed, and then there is room for another'
        );
      },
      // no reset: another address keeps the favourites, as always
      async d => {
        d.put(kept(A));
        const r = await d.visit({ faults: unread('settings.json', 2), steps: [['start'], ['wait', 1100], SET(B), STATE] });
        ok(
          r.out[0].code === 200 && r.out[1].j.fav.join() === key && r.out[1].j.recent.join() === recent,
          'without a reset the favourites stay with another address'
        );
      },
      async d => {
        d.put(kept(A));
        const r = await d.visit({ steps: [['start'], ...hold, RESET, SET(B), ['release'], ...send.slice(0, 3), ['wait', 1200], STATE] }),
          st = r.out[r.out.length - 1].j;
        ok(!/\d{10}/.test(text(st)), 'nor does a late one reach the playlist that came after ' + text(st));
        await clean('a late request, then another start', d);
      },
      // what belongs to the playlist of now is kept, also right before and after another one took its place
      async d => {
        d.put(kept(A));
        const r = await d.visit({ steps: [['start'], hold[1], SET(B), ['release'], ['wait', 1200], STATE] }),
          v = await d.look();
        ok(
          r.out[2].j.fav.join() === late + ',' + key && v.fav === late + ',' + key && v.on,
          'without a reset the last choice counts ' + text(v)
        );
      },
      async d => {
        d.put(kept(A));
        await d.visit({ steps: [['start'], ['hold', '/api/live/state', { op: 'recent', key }], ['release'], send[3], ['wait', 1200]] });
        await d.visit({ steps: [['start'], ['POST', '/api/live/state', { op: 'fav', key }], ['wait', 1200]] });
        const v = await d.look();
        ok(v.recent === key + ',' + recent && !v.fav && v.channels === 'Old', 'an ordinary choice is kept over a restart ' + text(v));
      },
      // after a reset, too, what is chosen while the channels of another address load counts, but nothing from before the reset
      async d => {
        d.put(kept(A));
        const [one, two] = live.parseM3U(M3U).channels.map(c => c.key),
          at = path => SET({ playlistUrl: s.url + path, epgUrl: '' });
        const r = await d.visit({
          steps: [
            ['start'],
            RESET,
            at('/good.m3u'),
            ['wait', 700],
            at('/slow.m3u'),
            ['POST', '/api/live/state', { op: 'fav', key: one, on: true }],
            ['POST', '/api/live/state', { op: 'recent', key: two }],
            ...send.slice(0, 2),
            ['wait', 1200],
            STATE,
          ],
        });
        ok(
          r.out
            .slice(3, 7)
            .map(x => x.code)
            .join() === '200,200,409,409',
          'after a reset: a choice while other channels load counts, one from before the reset does not'
        );
        ok(r.out[7].j.fav.join() === one && r.out[7].j.recent.join() === two, 'and is kept ' + text(r.out[7].j));
      },
      // a damaged address: what was watched can still be cleared
      async d => {
        d.put(Object.assign(kept(A), { 'settings.json': '{"playlistUrl":"http' }));
        const r = await d.visit({ steps: [['start'], send[4], send[0], ['wait', 1200], STATE] });
        ok(
          r.out[0].code === 200 && r.out[1].code === 409 && r.out[2].j.fav.join() === key && !r.out[2].j.recent.length,
          'without a playlist it can be cleared, and nothing is added'
        );
      },
    ],
    fn => fn(place())
  );
  // damaged is not unreadable: nobody can say whose the channels are
  put(Object.assign(kept(A), { 'settings.json': '{"playlistUrl":"http' }));
  r = await visit({ steps: START });
  v = seen(r);
  ok(
    v.on === false && !v.channels && v.fav === key && names() === 'settings.json,state.json' && /damaged/.test(r.said.join()),
    'a damaged address: it has to be set up again, the favourites stay ' + text(v)
  );
  s.server.close();
});
