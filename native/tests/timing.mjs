// The report of start times (tools/timing.mjs) against numbers worked out by hand. Run with node tests/timing.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { join, pairs, read, report, seen, sheet, summary } from '../tools/timing.mjs';

const HEAD = 'session,source,tv,webos,quickstart,launcher,case,run,first_s,lg_s,controls_s,answer_ms,result';
const line = (home, run, first, controls = '', result = 'ok', o = {}) =>
  [
    o.session || '2027-01-15-a',
    ...(o.where || ['measured', 'C4', '9.2', 'off']),
    home,
    o.case || 'off',
    run,
    first,
    o.lg ?? '',
    controls,
    o.answer ?? '',
    result,
  ].join();
const table = (...lines) => read([HEAD, ...lines, ''].join('\n'));
const refused = (text, why) => assert.throws(() => join([read(text)]), why);

// by hand: 9.0 11.0 14.0 are good, one has no picture. Middle 11, worst 14. Controls 10 and 16: middle 13, one not seen
const native = [line('native', 1, 9, 10), line('native', 2, '', '', 'no-picture'), line('native', 3, 14, 16), line('native', 4, 11)];
const rows = table(...native, line('luma', 1, 12, 12), line('luma', 2, 8, 9), line('luma', 3, 14, 15.5), line('luma', 4, 10.25, 11));
const mine = rows.filter(r => r.launcher === 'native');
assert.deepEqual(summary(mine, 'first_s'), { tries: 4, good: 3, missing: 0, middle: 11, worst: 14 });
assert.deepEqual(summary(mine, 'controls_s'), { tries: 4, good: 3, missing: 1, middle: 13, worst: 16 });
// luma minus native: 3, 0, -0.75. Run 2 failed with one of them, so it is no pair
assert.deepEqual(pairs(rows, 'native', 'luma', 'first_s'), { tried: 4, pairs: 3, middle: 0, less: 1, same: 1, more: 1 });
assert.deepEqual(pairs(rows, 'native', 'luma', 'controls_s'), { tried: 4, pairs: 2, middle: 0.75, less: 1, same: 0, more: 1 });
const text = report(rows);
assert.match(text, /\| native \| 3 of 4 \| 1 no-picture \| First picture, s \| 11 \| 14 \| 0 \|/);
assert.match(text, /\| luma minus native \| First picture, s \| 3 of 4 \| 0 \| 1 \| 1 \| 1 \|/);
assert.doesNotMatch(text, /faster|winner|wins|best/i);
assert.match(
  report(table(line('native', 1, 9, 10), line('luma', 1, 9))),
  /First answer, s \| 10 \| 10 \| 0 \|[^]*First answer, s \| - \| - \| 1 \|/
);
console.log('ok   middle, worst, missing and pairs are those worked out by hand, and no Home is called the winner');

// nothing good, nothing at all, only one Home, half a session
assert.match(
  report(table(line('native', 1, '', '', 'no-answer'), line('luma', 1, 9))),
  /\| native \| 0 of 1 \| 1 no-answer \| First picture, s \| - \| - \| 0 \|/
);
assert.match(report(table(line('native', 1, '', '', 'no-answer'), line('luma', 1, 9))), /Nothing to compare/);
assert.match(report(table(line('native', 1, 9), line('luma', 2, 8))), /Nothing to compare/);
assert.match(report(join([read(sheet('2027-01-15-a'))])), /says nothing about any Home/);
assert.doesNotMatch(report(rows), /Back from an app/);
console.log('ok   no good start, one Home only, an empty sheet and half a session are said as such');

// what was measured and what was simulated never meet, nor do two TVs or two settings of Quick Start+
const simulated = { where: ['simulated', 'none', 'none', 'none'], session: '2027-01-15-b' };
const mixed = report(
  join([
    rows,
    table(line('native', 1, 0.2, '', 'ok', simulated)),
    table(line('luma', 1, 5, '', 'ok', { session: '2027-01-16-a', where: ['measured', 'C4', '9.2', 'on'] })),
  ])
);
assert.equal(mixed.split('\n## ').length, 4);
assert.match(mixed, /## Simulated: a made-up TV on a computer/);
console.log('ok   measured and simulated times, and other conditions, stay in tables of their own');

// what cannot be right is refused, with the line
const h = HEAD + '\n';
refused(HEAD.replace('first_s', 'first_ms') + '\n', /"first_ms" is not known: only first_s, in that unit/);
refused(HEAD.replace('answer_ms', 'answer_s') + '\n', /only answer_ms/);
refused(HEAD + ',note\n', /"note" is not known/);
refused(HEAD.replace(',run', '') + '\n', /run is missing/);
refused(h + line('native', 1, '9 s'), /line 2: first_s cannot be/);
refused(h + line('native', 1, 9000), /first_s cannot be/);
refused(h + line('native', 1, '9,5'), /14 cells/);
refused(h + line('native', 1, -1), /first_s cannot be/);
refused(h + line('native', 1, 9, 8), /an answer before the first picture/);
refused(h + line('native', 1, ''), /ok without a first picture/);
refused(h + line('native', 1, 9, '', 'fine'), /result cannot be/);
refused(h + line('mine', 1, 9), /launcher cannot be/);
refused(h + line('native', 1, 9, '', 'ok', { where: ['measured', 'none', '9.2', 'off'] }), /needs the TV/);
refused(h + line('native', 1, 9, '', 'ok', { where: ['measured', '192.0.2.7', '9.2', 'off'] }), /tv cannot be/);
refused(h + line('native', 1, 9) + '\n' + line('native', 1, 9), /twice: 2027-01-15-a native off 1/);
refused(
  h + line('native', 1, 9) + '\n' + line('luma', 1, 9, '', 'ok', { where: ['measured', 'C4', '9.2', 'on'] }),
  /two kinds of conditions/
);
assert.throws(() => join([rows, rows]), /twice/);
assert.throws(() => sheet('my living room'), /a day and a letter/);
console.log('ok   other units, unknown columns and words, impossible times, the same run twice and free text are refused');

// LG's Home cannot have been there for longer than it took until this one came. What a failed try can have seen is fixed for each kind
const lg = (first, seconds, result = 'ok', o = {}) => h + line('native', 1, first, '', result, { lg: seconds, ...o });
refused(lg(5, 14), /line 2: LG's Home for 14 s before a picture that came after 5 s/);
refused(lg(5, 5.001), /LG's Home for 5.001 s/);
for (const [first, seconds] of [
  [5, 5],
  [5.001, 5],
  [5, 0],
  [5, ''],
  [14, 5],
])
  assert.equal(read(lg(first, seconds)).length, 1);
for (const result of ['no-picture', 'other-home', 'not-filmed']) {
  refused(lg(5, '', result), new RegExp('line 2: ' + result + ' has no first_s'));
  refused(lg('', '', result, { answer: 20 }), new RegExp(result + ' has no answer_ms'));
  assert.equal(read(lg('', 14, result))[0].lg_s, 14); // LG's Home was there all the same
}
refused(h + line('native', 1, 5, 6, 'no-answer'), /no-answer has no controls_s/);
assert.equal(read(h + line('native', 1, 5, '', 'no-answer'))[0].first_s, 5);
assert.equal(read(h + line('native', 1, 5, 6, 'restarted'))[0].controls_s, 6);
refused(h + line('native', 1, '', 6, 'restarted'), /an answer without a first picture/);
refused(h + line('native', 1, 0), /first_s cannot be 0/);
refused(h + line('lg', 1, 5, '', 'ok', { lg: 0 }), /stays empty for LG's own Home/);
console.log("ok   LG's Home for longer than the start took, and times a failed try cannot have, are refused with their line");

// by hand, five starts of each. Native: LG's Home came in two (2 and 1 s), not in two, nobody looked in one, so the middle of 0 0 1 2 is
// 0.5 and hides nothing. Luma is later with its picture and earlier with its arrow; one try failed after LG's Home had been there
const start = (home, run, first, controls, seconds, result = 'ok') => line(home, run, first, controls, result, { lg: seconds });
const five = table(
  start('native', 1, 8, 12, 0),
  start('native', 2, 9, 13, 2),
  start('native', 3, 9, 13, 0),
  start('native', 4, 10, '', 1),
  start('native', 5, 9, 14, ''),
  start('luma', 1, 10, 10.5, 0),
  start('luma', 2, 9, 9.5, 0),
  start('luma', 3, 11, 11, 0),
  start('luma', 4, '', '', 6, 'no-picture'),
  start('luma', 5, 10, '', '', 'no-answer'),
  start('classic', 1, 9, 9, ''),
  start('classic', 2, 9, 9, ''),
  line('lg', 1, 4, 5)
);
const of = home => five.filter(r => r.launcher === home);
assert.deepEqual(seen(of('native')), { tries: 5, first: 5, controls: 4, lg: { yes: 2, no: 2, unknown: 1 } });
assert.deepEqual(seen(of('luma')), { tries: 5, first: 4, controls: 3, lg: { yes: 1, no: 3, unknown: 1 } });
assert.deepEqual(summary(of('native'), 'first_s'), { tries: 5, good: 5, missing: 0, middle: 9, worst: 10 });
assert.deepEqual(summary(of('native'), 'lg_s'), { tries: 5, good: 5, missing: 1, middle: 0.5, worst: 2 });
assert.deepEqual(summary(of('luma'), 'controls_s'), { tries: 5, good: 3, missing: 0, middle: 10.5, worst: 11 });
assert.deepEqual(pairs(five, 'native', 'luma', 'first_s'), { tried: 5, pairs: 3, middle: 2, less: 0, same: 1, more: 2 });
assert.deepEqual(pairs(five, 'native', 'luma', 'controls_s'), { tried: 5, pairs: 3, middle: -2, less: 3, same: 0, more: 0 });
const told = report(five);
assert.match(
  told,
  /### From fully off\n\n\| Home \| Good \| First picture seen \| First arrow seen \| LG's Home came before it \| It did not \| Nobody looked \|/
);
assert.match(told, /\| native \| 5 of 5 \| 5 of 5 \| 4 of 5 \| 2 of 5 \| 2 of 5 \| 1 of 5 \|/);
assert.match(told, /\| luma \| 3 of 5 \| 4 of 5 \| 3 of 5 \| 1 of 5 \| 3 of 5 \| 1 of 5 \|/);
assert.match(told, /\| classic \| 2 of 2 \| 2 of 2 \| 2 of 2 \| 0 of 2 \| 0 of 2 \| 2 of 2 \|/);
assert.match(told, /\| lg \| 1 of 1 \| 1 of 1 \| 1 of 1 \| does not apply \|/);
assert.match(report(table(line('native', 1, 5, '', 'ok', { where: ['measured', 'C4', '9.2', 'on'] }))), /### On again, with Quick Start\+/);
console.log("ok   how often LG's Home came, did not, or nobody looked, and a later Home that answers earlier, as worked out by hand");

const dir = mkdtempSync(path.join(tmpdir(), 'calm-timing-'));
try {
  const tool = fileURLToPath(new URL('../tools/timing.mjs', import.meta.url)),
    good = path.join(dir, 'good.csv'),
    bad = path.join(dir, 'bad.csv');
  writeFileSync(good, '\ufeff' + [HEAD, ...native].join('\r\n'));
  writeFileSync(bad, h + line('native', 1, 'x'));
  assert.match(execFileSync('node', [tool, good], { encoding: 'utf8' }), /3 of 4/);
  assert.equal(execFileSync('node', [tool, '--sheet', '2027-01-15-a'], { encoding: 'utf8' }).split('\n').length, 1 + 45 + 1);
  const r = spawnSync('node', [tool, good, bad], { encoding: 'utf8' });
  assert.ok(r.status === 1 && !r.stdout && /table 2: line 2/.test(r.stderr) && !r.stderr.includes(dir));
} finally {
  rmSync(dir, { recursive: true });
}
console.log('ok   as a program: a report, an empty sheet of 45 lines, and exit code 1 without a report for a wrong table');
