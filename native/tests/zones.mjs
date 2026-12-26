// When the clocks change in each zone named on the command line, from 2026 to 2032: {zone: [[epoch, offset from then on], ...]}
const out = {};
for (const timeZone of process.argv.slice(2)) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const offset = t => {
    const p = Object.fromEntries(f.formatToParts(new Date(t * 1000)).map(x => [x.type, +x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - t;
  };
  let t = Date.UTC(2026, 0, 1) / 1000,
    now = offset(t);
  const list = [[t, now]];
  for (; t < Date.UTC(2033, 0, 1) / 1000; t += 7 * 86400) {
    let [a, b] = [t, t + 7 * 86400];
    if (offset(b) === now) continue;
    while (b - a > 1) {
      const m = Math.floor((a + b) / 2);
      if (offset(m) === now) a = m;
      else b = m;
    }
    now = offset(b);
    list.push([b, now]);
  }
  out[timeZone] = list;
}
console.log(JSON.stringify(out));
