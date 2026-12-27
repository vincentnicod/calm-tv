// What tools/matrix.mjs expects of the texts of each view: that they are there, and that they can be read.
//
// Readable is WCAG AA: 4.5, or 3 for large text (24 px and up, or bold from 19 px), compared without rounding: 4.499 is too low. The same
// text in the same place of a design is one cause, however many views show it. tools/contrast.json has the lowest ratio of each as it was
// accepted last.
// There is every text in tools/controls.txt: the made-up apps, names and values of fixtures/ and the words of Home, never a person's own.
// A text that leaves a view, a new one, a view that is not drawn any more: each is a change to look at. See `review` for how to accept it.
import { createHash } from 'node:crypto';
// With the stronger contrast of "Easier to see" (src/easier.rs) it is AAA: 7, or 4.5 for large text.
export const limit = (t, strict) => {
  const large = t.size >= 24 || (t.bold && t.size >= 19);
  return strict ? (large ? 4.5 : 7) : large ? 3 : 4.5;
};
const SLACK = 0.1; // clouds and rain move a little with the time of day
/** For people only, and never up: 4.4999 must not read as 4.5. */
export const show = ratio => (Math.floor(ratio * 1000 + 1e-6) / 1000).toFixed(3);

/** Options of the preview that can bring a person's own texts or pictures. No view of the matrix may have one, so none is ever recorded. */
export const PRIVATE = {
  '--guest': 'the name and password of the guest Wi-Fi',
  '--picture': 'a picture of the person’s own',
  '--service': 'whatever a real service answers: apps, playlist, calendar',
  '--data': 'the files of a real Home',
};
export const withheld = args => Object.keys(PRIVATE).filter(o => args.includes(o));

/** @returns {Map<string, {design: string, part: string, size: number, ratio: number, limit: number, text: string, view: string, count: number, low: number}>} */
export function causes(jobs) {
  const all = new Map();
  for (const j of jobs) {
    if (j.dim) continue; // the idle screen is meant to be dim
    for (const t of j.texts) {
      const key = [j.design, t.part || 'page', t.size + (t.bold ? ' bold' : '')].join(' | ');
      const old = all.get(key);
      const low = (old?.low || 0) + (t.ratio < limit(t, j.strict) ? 1 : 0);
      const worst = !old || t.ratio < old.ratio ? { ...t, design: j.design, view: j.name, limit: limit(t, j.strict) } : old;
      all.set(key, { ...worst, count: (old?.count || 0) + 1, low });
    }
  }
  return all;
}
const TOP = /^(clock|title|bar)/;
const SPACE = 8;
/** Texts at the top of Home whose drawn letters come too near each other: the time, the date, the large name and the buttons. */
export function touching(j) {
  const out = [];
  const top = j.texts.filter(t => TOP.test(t.part) && t.opacity === 1);
  top.forEach((a, i) => {
    for (const b of top.slice(i + 1)) {
      const beside = a.box[0] >= b.box[0] + b.box[2] || b.box[0] >= a.box[0] + a.box[2];
      const gap = Math.max(a.rows[0] - b.rows[1], b.rows[0] - a.rows[1]) - 1;
      if (!beside && gap < SPACE) out.push(`${j.name}: “${a.text}” and “${b.text}” are ${gap} px apart, needs ${SPACE}`);
    }
  });
  return out;
}
const sheet = t => /^(menu|find|toast)/.test(t.part);
/** Texts whose drawn letters lie on each other, anywhere on the screen. What a panel covers is not seen. */
export function covering(j) {
  const out = [];
  const over = (a, b) => a.box[0] < b.box[0] + b.box[2] && b.box[0] < a.box[0] + a.box[2] && a.rows[0] < b.rows[1] && b.rows[0] < a.rows[1];
  const all = j.texts.filter(t => t.opacity === 1);
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1))
      if (sheet(a) === sheet(b) && over(a, b)) out.push(`${j.name}: “${a.text}” and “${b.text}” lie on each other`);
  });
  return out;
}
/** What nobody can accept with `review`, one line each. `kept`: {lowest: {key: ratio}, exceptions: {key: {ratio, reason, picture}}} */
export function judge(all, kept) {
  const bad = [];
  for (const [key, c] of all) {
    const at = `${c.view}: “${c.text}” (${key})`,
      fine = kept.exceptions[key];
    if (c.ratio < c.limit && !fine) bad.push(`${at} is hard to read: ${show(c.ratio)}, needs ${c.limit}`);
    else if (c.ratio < c.limit && c.ratio < fine.ratio - 0.02)
      bad.push(`${at} is worse than its exception: ${show(c.ratio)}, was ${fine.ratio}`);
  }
  for (const key of Object.keys(kept.exceptions)) {
    const c = all.get(key);
    if (!c || c.ratio >= c.limit) bad.push(`the exception for ${key} is not needed any more`);
    else if (!kept.exceptions[key].reason || !kept.exceptions[key].picture) bad.push(`the exception for ${key} has no reason or picture`);
  }
  return bad;
}
/** What is not as it was accepted last in contrast.json. What is below the limit is for `judge` only. */
export function drift(all, kept) {
  const out = [];
  for (const [key, c] of all) {
    const before = kept.lowest[key];
    const at = `${c.view}: “${c.text}” (${key})`;
    if (c.ratio < c.limit) continue;
    if (before === undefined) out.push(`${at} has no accepted ratio yet: ${show(c.ratio)}`);
    else if (c.ratio < before - SLACK) out.push(`${at} is less readable than before: ${show(c.ratio)}, was ${before}`);
  }
  for (const key of Object.keys(kept.lowest))
    if (!all.has(key)) out.push(`nothing is measured any more for ${key}, was ${kept.lowest[key]}`);
  return out;
}
/** contrast.json after a review: a ratio within the slack stays, so that small steps do not add up. None below the limit gets in. */
export function lowest(all, kept) {
  const next = [...all].map(([key, c]) => {
    const before = kept.lowest[key];
    const same = before !== undefined && Math.abs(c.ratio - before) <= SLACK;
    return [key, same || c.ratio < c.limit ? before : Math.floor(c.ratio * 100) / 100];
  });
  return Object.fromEntries(next.filter(([, r]) => r !== undefined).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

const DIM = 'dim: not measured';
/** The texts of each view, `part: text`, a text that is there twice twice. A dim view says so itself: making one dim is a change too. */
export function controls(jobs) {
  const list = j => j.texts.map(t => `${t.part || 'page'}${t.cut ? ', cut' : ''}: ${t.text}`).sort();
  return new Map(jobs.map(j => [j.name, [...(j.dim ? [DIM] : []), ...list(j)]]));
}
/** How many texts these views have. */
export const count = views => [...views.values()].flat().filter(c => c !== DIM).length;
const without = (list, other) => {
  const rest = [...other];
  return list.filter(c => {
    const i = rest.indexOf(c);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
};
/** What is not as in controls.txt. The same text lost in many views is one line with all of them counted. */
export function missing(seen, expected) {
  const out = [];
  const gone = new Map();
  const add = (what, view) => gone.set(what, [...(gone.get(what) || []), view]);
  for (const [view, list] of expected) {
    if (!seen.has(view)) out.push(`${view} is not drawn any more, with ${count(new Map([[view, list]]))} texts`);
    else {
      for (const c of without(list, seen.get(view))) add(`is gone: ${c}`, view);
      for (const c of without(seen.get(view), list)) add(`is new: ${c}`, view);
    }
  }
  for (const view of seen.keys()) if (!expected.has(view)) out.push(`${view} is a new view`);
  for (const [what, views] of gone) out.push(`${views[0]}${views.length > 1 ? ` and ${views.length - 1} more views` : ''}: ${what}`);
  return out;
}
/** controls.txt: the views with the same texts, then one line for each part of the screen. */
export function write(views) {
  const same = new Map();
  for (const [view, list] of [...views].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const parts = new Map();
    for (const c of list) {
      const at = c.indexOf(': ');
      const text = c.slice(at + 2);
      if (/[\n|]/.test(text)) throw Error(`${view}: a text with a line break or a | cannot be listed`);
      parts.set(c.slice(0, at), [...(parts.get(c.slice(0, at)) || []), text]);
    }
    const body = [...parts].map(([part, texts]) => `  ${part}: ${texts.join(' | ')}\n`).join('');
    same.set(body, [...(same.get(body) || []), view]);
  }
  return [...same].map(([body, names]) => `${names.join(' ')}\n${body}`).join('');
}
export function read(text) {
  const views = new Map();
  let names = [];
  for (const line of text.split('\n').filter(Boolean)) {
    if (!line.startsWith('  ')) {
      names = line.split(' ');
      for (const n of names) views.set(n, []);
      continue;
    }
    const at = line.indexOf(': ');
    const part = line.slice(2, at);
    for (const t of line.slice(at + 2).split(' | ')) for (const n of names) views.get(n).push(`${part}: ${t}`);
  }
  return views;
}
/** The code that accepts exactly these changes. The matrix says it together with them; another change gives another code. */
export const review = changes =>
  createHash('sha256')
    .update([...changes].sort().join('\n'))
    .digest('hex')
    .slice(0, 8);
