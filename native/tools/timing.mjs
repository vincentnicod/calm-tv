// Start times of several Homes side by side, from a table that a person fills in (TIMES.md, part 2). Nothing is asked of a TV, and nothing
// is sent anywhere.
//   node tools/timing.mjs --sheet SESSION > my.csv    an empty table: 5 starts from off and 10 returns of each Home
//   node tools/timing.mjs my.csv [more.csv]           the report, in Markdown. Exit code 1: something in a table cannot be right
// One line is one start or one return. What was not seen stays empty and is counted as missing, never as 0. A try that failed stays in the
// table with its reason. The names of the columns hold the units; other units, unknown words and the same run twice are refused, and no
// column takes free text, so no name, address or app gets in.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { middle } from './numbers.mjs';

const word =
  (...list) =>
  v =>
    list.includes(v);
const time = most => v => v === '' || (/^\d{1,5}(\.\d{1,3})?$/.test(v) && Number(v) <= most);
// What can have been seen in a try that failed. LG's Home can have been there in all of them; every other time may stay empty
const SEEN = {
  'no-picture': [], // this Home never came
  'other-home': [], // another one came
  'not-filmed': [], // the film is missing, or ends before this Home's first picture
  'no-answer': ['first_s'], // it came, and no arrow moved the focus
  restarted: ['first_s', 'controls_s', 'answer_ms'], // up to where the TV started again
};
const FAILED = Object.keys(SEEN);
const COLUMNS = {
  session: v => /^\d{4}-\d{2}-\d{2}-[a-z]$/.test(v), // the day, and a letter for each round of that day
  source: word('measured', 'simulated'), // on a TV, or with a made-up one
  tv: v => /^[A-Z]\d$/.test(v) || v === 'none', // C4, G2
  webos: v => /^\d{1,2}(\.\d{1,2})?$/.test(v) || v === 'none',
  quickstart: word('on', 'off', 'none'),
  launcher: word('native', 'classic', 'luma', 'lg'),
  case: word('off', 'return'), // from fully off, or back from an app
  run: v => /^[1-9]\d?$/.test(v),
  first_s: time(300), // the press on the remote to the first picture of this Home
  lg_s: time(300), // how long LG's Home was seen before it, 0 when it was not
  controls_s: time(300), // the press to the first arrow that moves the focus
  answer_ms: time(60000), // an arrow later on to its picture
  result: word('ok', ...FAILED),
};
const NAMES = Object.keys(COLUMNS);
const TIMES = ['first_s', 'lg_s', 'controls_s', 'answer_ms'];
const LABEL = {
  first_s: 'First picture, s',
  lg_s: "LG's Home before it, s",
  controls_s: 'First answer, s',
  answer_ms: 'Arrow to picture, ms',
};
const WHERE = ['source', 'tv', 'webos', 'quickstart'];
const HOMES = ['native', 'classic', 'luma', 'lg'];
const near = (a, b) => a.replace(/_.*/, '') === b.replace(/_.*/, '');

/** The lines of one table. Throws with every line that cannot be right. */
export function read(text, name = 'table') {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/);
  const head = lines[0].split(',').map(s => s.trim());
  const wrong = [];
  for (const h of head)
    if (!NAMES.includes(h)) {
      const meant = NAMES.find(n => near(n, h));
      wrong.push(`the column ${JSON.stringify(h.slice(0, 20))} is not known` + (meant ? `: only ${meant}, in that unit` : ''));
    }
  for (const n of NAMES)
    if (head.filter(h => h === n).length !== 1) wrong.push(`the column ${n} is ${head.includes(n) ? 'there twice' : 'missing'}`);
  const rows = [];
  if (!wrong.length)
    lines.slice(1).forEach((line, i) => {
      if (!line.trim()) return;
      const cells = line.split(',').map(s => s.trim()),
        at = `line ${i + 2}`;
      if (cells.length !== NAMES.length) return wrong.push(`${at} has ${cells.length} cells instead of ${NAMES.length}`);
      const row = Object.fromEntries(head.map((h, j) => [h, cells[j]]));
      // a line of the empty sheet that nobody filled in
      if (row.result === '' && TIMES.every(t => row[t] === '')) return;
      for (const n of NAMES) if (!COLUMNS[n](row[n])) wrong.push(`${at}: ${n} cannot be ${JSON.stringify(row[n].slice(0, 20))}`);
      const n = Object.fromEntries(TIMES.map(t => [t, row[t] === '' ? null : Number(row[t])]));
      if (row.source === 'measured' && (row.tv === 'none' || row.webos === 'none' || row.quickstart === 'none'))
        wrong.push(`${at}: a measured line needs the TV, its webOS and Quick Start+`);
      if (n.first_s !== null && n.controls_s !== null && n.controls_s < n.first_s) wrong.push(`${at}: an answer before the first picture`);
      if (row.result === 'ok' && n.first_s === null) wrong.push(`${at}: ok without a first picture`);
      if (n.first_s === null && n.controls_s !== null) wrong.push(`${at}: an answer without a first picture`);
      for (const t of TIMES) if (t !== 'lg_s' && n[t] === 0) wrong.push(`${at}: ${t} cannot be 0. Leave empty what was not seen`);
      if (n.first_s !== null && n.lg_s > n.first_s)
        wrong.push(`${at}: LG's Home for ${n.lg_s} s before a picture that came after ${n.first_s} s`);
      if (row.launcher === 'lg' && n.lg_s !== null) wrong.push(`${at}: lg_s stays empty for LG's own Home`);
      if (SEEN[row.result])
        for (const t of TIMES)
          if (t !== 'lg_s' && n[t] !== null && !SEEN[row.result].includes(t)) wrong.push(`${at}: ${row.result} has no ${t}`);
      rows.push({ ...row, ...n, run: Number(row.run) });
    });
  if (wrong.length) throw new Error(wrong.map(w => `${name}: ${w}`).join('\n'));
  return rows;
}
const key = (r, names) => names.map(n => r[n]).join(' ');
/** All tables together: the same run twice counts nowhere, it is refused. One session has one TV in one state. */
export function join(tables) {
  const rows = tables.flat(),
    seen = new Set(),
    where = {},
    wrong = [];
  for (const r of rows) {
    const id = key(r, ['session', 'launcher', 'case', 'run']);
    if (seen.has(id)) wrong.push('twice: ' + id);
    seen.add(id);
    const state = key(r, WHERE);
    if ((where[r.session] ??= state) !== state) wrong.push(`${r.session} has two kinds of conditions: ${where[r.session]} and ${state}`);
  }
  if (wrong.length) throw new Error([...new Set(wrong)].join('\n'));
  return rows;
}
/** How often something was seen: in every try, the failed ones too. LG's Home before another one counts apart: seen, not there, nobody looked. */
export function seen(rows) {
  const lg = rows.filter(r => r.launcher !== 'lg');
  return {
    tries: rows.length,
    first: rows.filter(r => r.first_s !== null).length,
    controls: rows.filter(r => r.controls_s !== null).length,
    lg: lg.length
      ? { yes: lg.filter(r => r.lg_s > 0).length, no: lg.filter(r => r.lg_s === 0).length, unknown: lg.filter(r => r.lg_s === null).length }
      : null,
  };
}
const round = v => (v === null ? '-' : String(Number(v.toFixed(2))));
/** One time of one Home: how many tries, good ones, those without this time, the middle and the worst of the good ones. */
export function summary(rows, field) {
  const good = rows.filter(r => r.result === 'ok'),
    list = good.map(r => r[field]).filter(v => v !== null);
  return {
    tries: rows.length,
    good: good.length,
    missing: good.length - list.length,
    middle: middle(list),
    worst: list.length ? Math.max(...list) : null,
  };
}
/** The same run of the same session with both Homes. Their differences, b minus a: how many pairs, the middle, and which way they go. */
export function pairs(rows, a, b, field) {
  const has = r => r.result === 'ok' && r[field] !== null,
    of = (home, r) => rows.find(q => q.launcher === home && q.session === r.session && q.run === r.run);
  const tried = rows.filter(r => r.launcher === a && of(b, r));
  const list = tried.filter(r => has(r) && has(of(b, r))).map(r => Number((of(b, r)[field] - r[field]).toFixed(3)));
  return {
    tried: tried.length,
    pairs: list.length,
    middle: middle(list),
    less: list.filter(v => v < 0).length,
    same: list.filter(v => v === 0).length,
    more: list.filter(v => v > 0).length,
  };
}
export function report(rows) {
  const out = ['# Start times', ''];
  if (!rows.length) return [...out, 'Nothing has been filled in yet. That says nothing about any Home.', ''].join('\n');
  const groups = [...new Set(rows.map(r => key(r, WHERE)))].sort();
  for (const group of groups) {
    const all = rows.filter(r => key(r, WHERE) === group),
      r0 = all[0];
    out.push(
      r0.source === 'measured'
        ? `## Measured: ${r0.tv}, webOS ${r0.webos}, Quick Start+ ${r0.quickstart}`
        : '## Simulated: a made-up TV on a computer. It says nothing about a real one',
      '',
      'Sessions: ' + [...new Set(all.map(r => r.session))].sort().join(', '),
      ''
    );
    const off = r0.quickstart === 'on' ? 'On again, with Quick Start+ (the TV was not fully off)' : 'From fully off';
    for (const [c, title] of Object.entries({ off, return: 'Back from an app' })) {
      const list = all.filter(r => r.case === c);
      if (!list.length) continue;
      const homes = HOMES.filter(h => list.some(r => r.launcher === h));
      out.push(
        `### ${title}`,
        '',
        "| Home | Good | First picture seen | First arrow seen | LG's Home came before it | It did not | Nobody looked |",
        '|---|---|---|---|---|---|---|'
      );
      for (const h of homes) {
        const mine = list.filter(r => r.launcher === h),
          s = seen(mine),
          of = n => `${n} of ${s.tries}`;
        const lg = s.lg ? [s.lg.yes, s.lg.no, s.lg.unknown].map(of) : ['does not apply', '', ''];
        out.push(`| ${[h, of(mine.filter(r => r.result === 'ok').length), of(s.first), of(s.controls), ...lg].join(' | ')} |`);
      }
      out.push('', '| Home | Good | Failed | | Middle | Worst good one | Not seen |', '|---|---|---|---|---|---|---|');
      for (const h of homes) {
        const mine = list.filter(r => r.launcher === h),
          bad = mine.filter(r => r.result !== 'ok');
        const why = FAILED.filter(f => bad.some(r => r.result === f)).map(f => `${bad.filter(r => r.result === f).length} ${f}`);
        TIMES.forEach((t, i) => {
          const s = summary(mine, t);
          if (i && list.every(r => r[t] === null)) return; // nobody looked for this one
          out.push(
            `| ${i ? '' : h} | ${i ? '' : `${s.good} of ${s.tries}`} | ${i ? '' : why.join(', ') || '0'} | ${LABEL[t]} | ${round(s.middle)} | ${round(s.worst)} | ${s.missing} |`
          );
        });
      }
      out.push('');
      const compared = [];
      homes.forEach((a, i) =>
        homes.slice(i + 1).forEach(b =>
          TIMES.forEach(t => {
            const p = pairs(list, a, b, t);
            if (p.pairs)
              compared.push(
                `| ${b} minus ${a} | ${LABEL[t]} | ${p.pairs} of ${p.tried} | ${round(p.middle)} | ${p.less} | ${p.same} | ${p.more} |`
              );
          })
        )
      );
      if (compared.length)
        out.push(
          'The same run of the same session, one Home minus the other. Below zero: the first one took less time.',
          '',
          '| | | Pairs | Middle difference | Less | The same | More |',
          '|---|---|---|---|---|---|---|',
          ...compared,
          ''
        );
      else out.push('Nothing to compare: no run was good with two Homes.', '');
    }
  }
  out.push(
    "A failed or missing run is in no middle and no worst time: read how often something was seen before the times. The middle of LG's Home can be 0 although it came. Few pairs say little.",
    ''
  );
  return out.join('\n');
}
export function sheet(session) {
  if (!COLUMNS.session(session)) throw new Error('a session is a day and a letter, such as 2027-01-15-a');
  const lines = [];
  for (const [c, n] of [
    ['off', 5],
    ['return', 10],
  ])
    for (let run = 1; run <= n; run++) for (const h of HOMES.slice(0, 3)) lines.push(`${session},measured,,,,${h},${c},${run},,,,,`);
  return [NAMES.join(','), ...lines, ''].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--sheet') process.stdout.write(sheet(args[1] || ''));
    else if (!args.length) throw new Error('which table? See the first lines of tools/timing.mjs');
    else process.stdout.write(report(join(args.map((f, i) => read(readFileSync(f, 'utf8'), `table ${i + 1}`)))));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
