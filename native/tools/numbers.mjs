// What a list of measured times says, and how native/src/times.rs writes them down. trial.sh (do_times) follows the same rules:
// the middle of an even number is halfway between the two in the middle, a line that is not whole does not count, and the times are those of
// the session that was asked for or none.
const plain = v => typeof v === 'number' && Number.isFinite(v);
export function middle(list) {
  const a = list.filter(plain).sort((x, y) => x - y);
  if (!a.length) return null;
  return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
}
/** One field of many runs. A run that failed or has no such time is counted, and left out of the times. */
export function summary(runs, field) {
  const times = runs.filter(r => r.result === 'ok' && plain(r[field])).map(r => r[field]);
  return { of: runs.length, good: times.length, middle: middle(times), worst: times.length ? Math.max(...times) : null };
}
const number = v => /^\d+$/.test(v) && v.length <= 9;
const part = v => /^\d+(\.\d+)?$/.test(v) && v.length <= 12;
/** The number of a session as the switch holds it, or null. */
export const session = text => /^[\d-]{1,32}$/.exec(text.trim())?.[0] ?? null;
/** One line as times.rs writes it: [kind, numbers], or null. */
function read(line) {
  const [kind, ...w] = line.split(' ');
  if (kind === 'full') return w.length ? null : [kind, []];
  if (kind === 'first') {
    const named = (w.length === 5 || (w.length === 7 && w[5] === 'cards')) && w[1] === 'up' && w[3] === 'memory';
    const n = [w[0], w[2], w[4], ...w.slice(6)];
    return named && n.every(number) ? [kind, n.map(Number)] : null;
  }
  if (kind === 'move') return w.length === 4 && [number, part, part, number].every((good, i) => good(w[i])) ? [kind, w.map(Number)] : null;
  return ['dock', 'return', 'key'].includes(kind) && w.length === 1 && number(w[0]) ? [kind, w.map(Number)] : null;
}
/**
 * The sessions of a times.txt in the order they began. `bad` counts lines that cannot be read. The last line counts only when it was written
 * to its end. Times from before there were sessions have the id ''. What follows a broken number of a session belongs to none.
 */
export function sessions(text) {
  const all = new Map();
  const open = id => {
    if (!all.has(id))
      all.set(id, {
        id,
        starts: 0,
        bad: 0,
        full: false,
        first: [],
        up: [],
        memory: [],
        cards: [],
        dock: [],
        return: [],
        key: [],
        move: [],
      });
    return all.get(id);
  };
  let now,
    named = false;
  for (const line of (text + 'x').split('\n')) {
    if (/^\s*session/.test(line)) {
      const id = /^session ([\d-]{1,32})$/.exec(line)?.[1];
      named = true;
      now = id && open(id);
      if (now) now.starts++;
      continue;
    }
    if (line === '' || line === 'x') continue;
    if (!named) now = open('');
    if (!now) continue;
    const [kind, n] = read(line) || ['bad'];
    if (kind === 'bad') now.bad++;
    else if (kind === 'full') now.full = true;
    else if (kind === 'first') ['first', 'up', 'memory', 'cards'].forEach((f, i) => i < n.length && now[f].push(n[i]));
    else now[kind].push(kind === 'move' ? n : n[0]);
  }
  return [...all.values()];
}
/**
 * The session with this number in all the files there are, [{ name, text }]. state: "ok" with the session, "no session" without a number
 * (the switch is off or holds none), "missing", or "more than one file". Never another session in its place. Two equal files are one.
 */
export function pick(files, id) {
  if (!id) return { state: 'no session', session: null, names: [] };
  const found = files
    .filter((f, i) => files.findIndex(g => g.text === f.text) === i)
    .map(f => ({ name: f.name, session: sessions(f.text).find(s => s.id === id) }))
    .filter(f => f.session);
  const state = !found.length ? 'missing' : found.length > 1 ? 'more than one file' : 'ok';
  return { state, session: state === 'ok' ? found[0].session : null, names: found.map(f => f.name) };
}

// ---- away and back while the service goes ----
/**
 * How many times Home went away and came back on each side of the end of the service. `run` is what the probe reports: `log` has the five
 * times of each round (away, in front again, its picture, the press, its picture) and `clock` what makes them times of the computer's clock,
 * at the beginning and at the end. `stop` is { asked, gone }, both by that clock: when the service was told to end, and when it was seen that
 * its process had ended and nobody answered. A round counts before when it was over as the service was asked, and after when it only began
 * once the service was gone. What is in between belongs to neither. `why` says what makes the run worthless, and is empty when it is good.
 */
export function sides(run, stop, { rounds, before: least, after: most }) {
  const log = Array.isArray(run.log) ? run.log : [],
    out = { rounds: log.length, before: 0, between: 0, after: 0, across: null, why: [] };
  const bad = why => out.why.push(why);
  if (log.length !== rounds) bad(`${log.length} rounds instead of ${rounds}`);
  if (run.returns?.length !== log.length || run.keys?.length !== log.length) bad('not one picture and one answered press for each round');
  let last = -Infinity;
  const wrong = log.findIndex((t, i) => {
    const fine =
      Array.isArray(t) &&
      t.length === 5 &&
      t.every(plain) &&
      t.every((v, k) => v >= (k ? t[k - 1] : last)) &&
      t[4] > t[0] &&
      Math.abs(t[2] - t[1] - run.returns?.[i]) < 0.001 &&
      Math.abs(t[4] - t[3] - run.keys?.[i]) < 0.001;
    last = fine ? t[4] : last;
    return !fine;
  });
  if (wrong >= 0) bad(`round ${wrong + 1} is missing a time, is out of order, is there twice or does not fit its press`);
  const [first, end] = run.clock || [];
  if (!plain(first) || !plain(end) || Math.abs(first - end) > 5) bad('the clock of the computer was changed meanwhile');
  if (!plain(stop?.asked)) bad('the service was never asked to end');
  else if (!plain(stop.gone)) bad('the service did not end');
  else if (stop.gone < stop.asked) bad('the service was gone before it was asked');
  if (out.why.length) return out;
  log.forEach((t, i) => {
    const [from, to] = [t[0] + first, t[4] + first];
    if (to < stop.asked) out.before++;
    else if (from > stop.gone) out.after++;
    else out.between++;
    if (from <= stop.gone && to >= stop.gone) out.across = i + 1;
  });
  if (out.before < least) bad(`only ${out.before} rounds before the service was asked to end`);
  if (out.after < most) bad(`only ${out.after} rounds after it had gone`);
  return out;
}

// ---- the starts of tools/starts.mjs ----
const NEAR = 30;
const near = (a, b) => plain(a) && plain(b) && Math.abs(a - b) < NEAR;
/**
 * Does one start count? "ok", or why not. `said` is what the probe reports, `picked` what `pick` found of the same start in the file Home
 * writes for itself. The two are timed apart and have to tell the same.
 */
export function judge(said, picked) {
  if (!plain(said.first)) return 'no picture';
  if (!said.done) return 'no answer: ' + (said.missing || 'not said why');
  if (![said.queued, said.handled, said.submitted].every(plain)) return 'no answer: a time of the press is missing';
  if (said.queued < said.first || said.handled < said.queued || said.submitted < said.handled)
    return 'the times of the press are not in order';
  if (picked.state !== 'ok') return 'times.txt: ' + picked.state;
  const s = picked.session;
  if (s.starts !== 1 || s.first.length !== 1 || s.bad || s.full) return 'times.txt is not that of one whole start';
  if (!near(s.first[0], said.first) || s.cards[0] !== said.cards) return 'times.txt has another first picture';
  if (plain(said.dock) ? s.dock.length !== 1 || !near(s.dock[0], said.dock) : s.dock.length)
    return 'times.txt says something else about the dock';
  if (s.key.length !== 1) return s.key.length ? 'times.txt has more than one answered key' : 'times.txt has no answered key';
  if (!near(s.key[0], said.submitted - said.handled)) return 'times.txt has another time for the key';
  return 'ok';
}
const FIELDS = ['first', 'ways', 'dock', 'usable', 'waited', 'drew', 'answered', 'own'];
const gap = (a, b) => (plain(a) && plain(b) ? b - a : null);
const why = list => {
  const n = {};
  for (const r of list) if (r.result !== 'ok') n[r.result] = (n[r.result] || 0) + 1;
  return n;
};
const count = list => ({
  of: list.length,
  good: list.filter(r => r.result === 'ok').length,
  silent: list.filter(r => !plain(r.submitted)).length,
  why: why(list),
});
/**
 * All starts summed up by case: how many there were and counted, how many had no answer and why, and of each time the middle and the worst of
 * those that counted. waited: queued to handled. drew: handled to submitted. answered: both. own: the same key in times.txt.
 */
export function table(runs) {
  const by = {};
  for (const r of runs) (by[r.case] ||= []).push(r);
  const cases = {};
  for (const [name, list] of Object.entries(by)) {
    const full = list.map(r => ({
      ...r,
      waited: gap(r.queued, r.handled),
      drew: gap(r.handled, r.submitted),
      answered: gap(r.queued, r.submitted),
    }));
    cases[name] = { ...count(list), cards: [...new Set(list.filter(r => r.result === 'ok').map(r => r.cards ?? null))] };
    for (const f of FIELDS) cases[name][f] = summary(full, f);
  }
  return { total: count(runs), cases };
}
/** The same as text, with a table for TIMES.md. */
export function print({ total, cases }) {
  const cell = (s, good) => {
    if (!good) return '-';
    if (!s.good) return 'never';
    return `${Math.round(s.middle)} (${Math.round(s.worst)})` + (s.good < good ? `, in ${s.good} of ${good}` : '');
  };
  const rows = Object.entries(cases).map(([name, c]) => [
    name,
    `${c.good} of ${c.of}`,
    c.silent,
    c.cards.map(n => n ?? '-').join(', ') || '-',
    ...FIELDS.map(f => cell(c[f], c.good)),
  ]);
  return [
    '| Case | Counted | No answer | Apps on the first picture | First picture | Controls | Dock shown | An app opens | Queued to handled | Handled to picture | Queued to picture | The same in times.txt |',
    '|' + '---|'.repeat(FIELDS.length + 4),
    ...rows.map(r => `| ${r.join(' | ')} |`),
    '',
    `${total.of} starts, ${total.good} counted, ${total.silent} without an answer. Middle and worst of those that counted, in ms.`,
    ...Object.entries(total.why).map(([w, n]) => `- ${n} × ${w}`),
  ].join('\n');
}
