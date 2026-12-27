// The rules of tools/contrast.mjs: one cause for each control, new, worsened and lost ones are found, no private view gets in.
// Run with node tests/contrast.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  show,
  covering,
  touching,
  withheld,
  write,
} from '../tools/contrast.mjs';

const text = (o = {}) => ({ text: 'Name', size: 30, part: 'dock', ratio: 5, ...o });
const job = (name, texts, o = {}) => ({ name, design: 'one', texts, ...o });
const NONE = { lowest: {}, exceptions: {} };
const say = (texts, kept = NONE, o) => judge(causes([job('one-home', texts, o)]), kept);

const twice = causes([job('one-home', [text({ ratio: 2.9 }), text({ ratio: 4 })]), job('one-bar', [text({ ratio: 2.7 })])]);
assert.equal(twice.size, 1);
assert.deepEqual(
  [...twice.values()].map(c => [c.ratio, c.view, c.count, c.low]),
  [[2.7, 'one-bar', 3, 2]]
);
assert.equal(judge(twice, NONE).length, 1, 'one control in two views is one cause');

for (const [size, bold, ratio, fine] of [
  [24, false, 3, true],
  [24, false, 2.999, false],
  [24, false, 2.99999, false],
  [23, false, 4.499, false],
  [23, false, 4.49999, false],
  [23, false, 4.5, true],
  [19, true, 3, true],
  [19, true, 2.999, false],
  [18, true, 4.4, false],
])
  assert.equal(say([text({ size, bold, ratio })]).length, fine ? 0 : 1, `${size} px at ${ratio}`);

// With the stronger contrast of "Easier to see"
for (const [size, ratio, fine] of [
  [23, 6.999, false],
  [23, 7, true],
  [24, 4.499, false],
  [24, 4.5, true],
])
  assert.equal(say([text({ size, ratio })], NONE, { strict: true }).length, fine ? 0 : 1, `strict: ${size} px at ${ratio}`);

assert.deepEqual([4.49999, 4.5, 2.999, 3, 21].map(show), ['4.499', '4.500', '2.999', '3.000', '21.000'], 'never rounded up');

const key = 'one | dock | 30';
const moved = (ratio, before) => drift(causes([job('one-home', [text({ ratio })])]), { lowest: before, exceptions: {} });
assert.deepEqual(moved(5, { [key]: 5.05 }), []);
assert.match(moved(5, { [key]: 6 })[0], /less readable than before: 5.000, was 6/);
assert.match(moved(5, {})[0], /no accepted ratio yet/);
assert.match(moved(5, { [key]: 5, 'one | bar | 26': 7 })[0], /nothing is measured any more for one \| bar \| 26, was 7/);
// After a review: small steps do not add up, a low one never gets in
const next = (ratio, before) => lowest(causes([job('one-home', [text({ ratio })])]), { lowest: before, exceptions: {} })[key];
assert.deepEqual(
  [next(4.95, { [key]: 5 }), next(4.8, { [key]: 5 }), next(6.789, { [key]: 5 }), next(2.9, { [key]: 5 })],
  [5, 4.8, 6.78, 5]
);
assert.equal(next(2.9, {}), undefined);
const known = ratio => ({ lowest: {}, exceptions: { [key]: { ratio, reason: 'why', picture: 'a.png' } } });
assert.deepEqual(say([text({ ratio: 2.8 })], known(2.8)), []);
assert.match(say([text({ ratio: 2.7 })], known(2.8))[0], /worse than its exception/);
assert.match(say([text({ ratio: 3.4 })], known(2.8))[0], /not needed any more/);
assert.match(say([text({ ratio: 2.8 })], { lowest: {}, exceptions: { [key]: { ratio: 2.8 } } })[0], /no reason or picture/);
assert.equal(say([text({ ratio: 2.8, part: 'bar' })], known(2.8)).length, 2, 'an exception is for one control');
assert.deepEqual(say([text({ ratio: 1.2 })], NONE, { dim: true }), []);
const place = (part, x, w, rows, o = {}) => ({ text: part, part, box: [x, 0, w, 0], rows, opacity: 1, ...o });
const near = (...texts) => touching({ name: 'one-home', texts }).length;
assert.equal(near(place('clock', 96, 200, [138, 163]), place('title', 96, 400, [163, 230])), 1, 'the title starts in the date');
assert.equal(near(place('clock', 96, 200, [138, 163]), place('title', 96, 400, [171, 230])), 1);
assert.equal(near(place('title', 96, 400, [172, 230]), place('clock', 96, 200, [138, 163])), 0, 'in any order');
assert.equal(near(place('clock', 96, 200, [138, 163]), place('bar', 296, 90, [140, 160])), 0, 'beside each other');
assert.equal(near(place('clock', 96, 200, [138, 163]), place('dock', 96, 200, [140, 160])), 0, 'only the top');
assert.equal(near(place('clock', 96, 200, [138, 163]), place('title', 96, 200, [140, 160], { opacity: 0.4 })), 0, 'one on its way out');
const over = (...texts) => covering({ name: 'one-home', texts }).length;
assert.equal(over(place('page', 96, 200, [138, 163]), place('page', 200, 200, [160, 190])), 1, 'two lines of a widget');
assert.equal(over(place('page', 96, 200, [138, 163]), place('page', 200, 200, [163, 190])), 0, 'below it');
assert.equal(over(place('clock', 96, 200, [138, 163]), place('bar', 200, 200, [140, 160])), 1, 'a button on the time');
assert.equal(over(place('clock', 96, 200, [138, 163]), place('menu', 200, 200, [140, 160])), 0, 'a panel covers it');

// A text that leaves a view is found while others stay, once for all views; so are a new one, a cut one and a view that is gone or dim
const full = [text(), text({ text: 'Search', part: 'bar' }), text({ text: 'Search', part: 'bar' }), text({ text: 'Find', part: '' })];
const was = controls([job('one-home', full), job('one-bar', full), job('one-idle', [text()], { dim: true })]);
const now = (texts, o) =>
  missing(controls([job('one-home', texts, o), job('one-bar', full), job('one-idle', [text()], { dim: true })]), was);
assert.deepEqual(now(full), []);
assert.deepEqual(now(full.slice(1)), ['one-home: is gone: dock: Name']);
assert.deepEqual(now(full.toSpliced(1, 1)), ['one-home: is gone: bar: Search'], 'one of two with the same name');
assert.deepEqual(now([...full.slice(1), text({ cut: true })]), ['one-home: is gone: dock: Name', 'one-home: is new: dock, cut: Name']);
assert.deepEqual(now([...full, text({ text: 'More' })]), ['one-home: is new: dock: More']);
assert.deepEqual(now(full, { dim: true }), ['one-home: is new: dim: not measured'], 'dim is a change, not a way out');
assert.deepEqual(missing(controls([job('one-home', full.slice(1)), job('one-bar', full.slice(1)), job('one-new', full)]), was).sort(), [
  'one-home and 1 more views: is gone: dock: Name',
  'one-idle is not drawn any more, with 1 texts',
  'one-new is a new view',
]);
assert.equal(count(was), 9);
assert.deepEqual([...read(write(was))].sort(), [...was].sort());
assert.throws(() => write(new Map([['one-home', ['dock: a | b']]])), /cannot be listed/);
// Only the changes that were shown can be accepted
assert.equal(review(['a', 'b']), review(['b', 'a']));
assert.notEqual(review(['a', 'b']), review(['a']));

// What is kept: nothing at all drawn, or one label less in one view, is not fine
const kept = JSON.parse(fs.readFileSync(new URL('../tools/contrast.json', import.meta.url)));
const list = read(fs.readFileSync(new URL('../tools/controls.txt', import.meta.url), 'utf8'));
assert.equal(drift(causes([]), kept).length, Object.keys(kept.lowest).length);
assert.ok(Object.keys(kept.lowest).length > 400);
assert.equal(missing(new Map(), list).length, list.size);
const less = new Map(list);
less.set(
  'classic-home',
  list.get('classic-home').filter(c => c !== 'bar: Rechercher')
);
assert.deepEqual(missing(less, list), ['classic-home: is gone: bar: Rechercher']);
assert.ok(less.get('classic-home').length > 5);
// Private screens stay out
for (const option of Object.keys(PRIVATE)) assert.deepEqual(withheld(['--theme', 'lin', option, 'x']), [option]);
assert.deepEqual(withheld(['--theme', 'lin', '--fixture', 'long']), []);
console.log(
  `ok   readable text: limits without rounding, one cause for each control, new, worse and outdated ones, and letters that touch; ` +
    `${count(list)} texts of ${list.size} views: none leaves unseen`
);
