// The dashboard's calendar (helper/calendar.js): its secret address, the days it reads, repeats and zones. All events are made up.
const fs = require('fs'),
  path = require('path');
const { ok, req, run } = require('./lib');
const { create, checked, read, rule, falls } = req('calendar');

const file = (...events) =>
  ['BEGIN:VCALENDAR', ...events.map(e => ['BEGIN:VEVENT', ...e, 'END:VEVENT'].join('\r\n')), 'END:VCALENDAR'].join('\r\n');
const sec = s => Date.parse(s) / 1000;
const NOW = sec('2026-12-22T18:42:00Z'); // 19:42 in Zurich
const titles = async (...e) => (await read(file(...e), NOW, 3600)).map(x => x.title);
const starts = async (...e) => (await read(file(...e), NOW, 3600)).map(x => new Date(x.start * 1000).toISOString().slice(0, 16));

run(async () => {
  // the address
  ok(checked({ address: 'webcal://calendar.example/x.ics' }).address === 'https://calendar.example/x.ics', 'webcal is https');
  ok(
    ['http://calendar.example/x', 'https://a b', 'https://me:pw@calendar.example/x', 'file:///etc/passwd', '', null, 'x'].every(
      address => checked({ address }) === null
    ),
    'nothing else is taken'
  );
  let asked = [],
    body = file(['DTSTART:20261223T080000Z', 'SUMMARY:Secret meeting']);
  const c = create({
    now: () => NOW * 1000,
    read: async (u, o) => (asked.push([u, o]), { body: Buffer.from(body) }),
  });
  ok(c.about() === null && c.key() === null, 'none at first');
  const said = JSON.stringify(c.set({ address: 'https://calendar.example/private-token/basic.ics', titles: true }));
  const kept = path.join(process.env.CYTV_DIR, 'native', 'calendar.json');
  ok(
    !/token/.test(said + JSON.stringify(c.about()) + c.key()) && c.about().host === 'calendar.example',
    'a device is told whose it is, not the address'
  );
  ok((fs.statSync(kept).mode & 0o777) === 0o600, 'the file is for root only');
  let r = await c.load();
  ok(
    r.events[0].title === 'Secret meeting' && asked[0][1].quiet && asked[0][1].allowHttp === false && asked[0][1].refuseLocal,
    'read over https, its path not noted'
  );
  const before = c.key();
  ok(c.set({ address: '', titles: false }).ok && c.key() !== before, 'the titles can be turned off without the address');
  r = await c.load();
  ok(asked[1][0] === asked[0][0] && r.events.length === 1 && !/Secret/.test(JSON.stringify(r)), 'then only the times are handed on');
  ok(c.set({ address: 'nonsense' }).error === 'calendar' && c.about(), 'a wrong address changes nothing');
  body = '<html>sign in</html>';
  ok(
    await c.load().then(
      () => false,
      () => true
    ),
    'a page that is no calendar is a failure'
  );
  const unlink = fs.unlinkSync;
  try {
    fs.unlinkSync = () => {
      throw Object.assign(new Error('read only'), { code: 'EROFS' });
    };
    ok(c.set(null).error === 'space', 'a failed deletion is never reported as removal');
  } finally {
    fs.unlinkSync = unlink;
  }
  c.set(null);
  ok(c.about() === null && !fs.existsSync(kept), 'removed');

  // what is noted for the report
  const diag = req('diag'),
    notes = [],
    note = diag.note;
  diag.note = (k, what) => notes.push(what);
  await req('fetch')
    .read('https://127.0.0.1:1/private-token', { quiet: true })
    .catch(() => {});
  diag.note = note;
  ok(notes.length === 1 && !/token/.test(notes[0]), 'the report has only the host');

  // events
  ok(
    (
      await titles(
        ['DTSTART:20261222T170000Z', 'DTEND:20261222T180000Z', 'SUMMARY:over'],
        ['DTSTART:20261222T180000Z', 'DTEND:20261222T190000Z', 'SUMMARY:now'],
        ['DTSTART:20261222T200000Z', 'DURATION:PT1H', 'SUMMARY:later\\, with a comma and\r\n  a fold'],
        ['DTSTART;VALUE=DATE:20261222', 'SUMMARY:all day'],
        ['DTSTART;VALUE=DATE:20261221', 'SUMMARY:yesterday'],
        ['DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261224', 'SUMMARY:trip'],
        ['DTSTART:20270201T100000Z', 'SUMMARY:far away'],
        ['DTSTART:20261224T100000Z', 'STATUS:CANCELLED', 'SUMMARY:cancelled'],
        ['DTSTART:20261225T100000Z', 'CLASS:PRIVATE', 'SUMMARY:hidden'],
        ['DTSTART:20261226T100000Z', 'BEGIN:VALARM', 'SUMMARY:alarm', 'END:VALARM', 'SUMMARY:with alarm'],
        ['DTSTART:garbage', 'SUMMARY:broken'],
        ['SUMMARY:empty']
      )
    ).join('|') === 'trip|all day|now|later, with a comma and a fold||with alarm',
    'what is on or comes within two weeks, private titles left out'
  );
  // zones
  ok(
    (
      await starts(
        ['DTSTART;TZID=Europe/Zurich:20261223T090000'],
        ['DTSTART;TZID="America/New_York":20261223T090000'],
        ['DTSTART:20261224T000000Z']
      )
    ).join() === '2026-12-23T08:00,2026-12-23T14:00,2026-12-24T00:00',
    'times in their zones'
  );
  const own = await read(
    file(['DTSTART;TZID=W. Europe Standard Time:20261223T090000', 'DTEND;TZID=W. Europe Standard Time:20261223T100000']),
    NOW,
    3600
  );
  ok(
    own[0].local && own[0].start === sec('2026-12-23T09:00:00Z') && own[0].end - own[0].start === 3600,
    'an unknown zone is the time on this clock'
  );
  // repeats
  const weekly = ['DTSTART;TZID=Europe/Zurich:20200106T180000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', 'UID:a'];
  ok((await starts(weekly)).join() === '2026-12-28T17:00,2026-12-30T17:00', 'every second week on two days, in winter time');
  ok(
    (
      await titles(
        ['DTSTART:20261221T200000Z', 'RRULE:FREQ=DAILY;COUNT=5', 'EXDATE:20261223T200000Z', 'UID:b', 'SUMMARY:b'],
        ['DTSTART:20261224T210000Z', 'RECURRENCE-ID:20261224T200000Z', 'UID:b', 'SUMMARY:moved']
      )
    ).join() === 'b,moved,b',
    'a number of times, one left out and one moved'
  );
  ok((await starts(['DTSTART:20261220T100000Z', 'RRULE:FREQ=DAILY;UNTIL=20261224T100000Z'])).length === 2, 'until its last day');
  const yearly = await starts(['DTSTART;VALUE=DATE:19800224', 'RRULE:FREQ=YEARLY'], ['DTSTART;VALUE=DATE:19801231', 'RRULE:FREQ=YEARLY']);
  ok(yearly.join() === '2026-12-31T00:00', 'a birthday');
  const day = s => Math.floor(sec(s + 'T00:00:00Z') / 86400);
  const dates = (text, from, to) => {
    const first = day(from),
      r = rule(text, first),
      out = [];
    for (let d = first; d <= day(to); d++) if (falls(r, d)) out.push(new Date(d * 86400000).toISOString().slice(5, 10));
    return out.join();
  };
  ok(dates('FREQ=MONTHLY;BYDAY=-1FR', '2026-01-30', '2026-04-30') === '01-30,02-27,03-27,04-24', 'the last Friday');
  ok(dates('FREQ=MONTHLY;BYDAY=2TU', '2026-01-13', '2026-03-31') === '01-13,02-10,03-10', 'the second Tuesday');
  ok(
    dates('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', '2026-01-30', '2026-05-31') === '01-30,02-27,03-31,04-30,05-29',
    'the last working day'
  );
  ok(dates('FREQ=MONTHLY', '2026-01-31', '2026-05-31') === '01-31,03-31,05-31', 'the 31st only where there is one');
  ok(
    dates('FREQ=MONTHLY;BYMONTHDAY=-1;INTERVAL=2', '2026-01-31', '2026-06-30') === '01-31,03-31,05-31',
    'the last day of every second month'
  );
  ok(dates('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', '2025-11-27', '2027-12-01') === '11-27,11-26,11-25', 'the fourth Thursday of November');
  ok(rule('FREQ=HOURLY', 0) === null && rule('FREQ=YEARLY;BYWEEKNO=20', 0) === null, 'rare rules are not guessed');
  ok((await starts(['DTSTART:20261223T100000Z', 'RRULE:FREQ=YEARLY;BYWEEKNO=52'])).length === 1, 'their first event still shows');
  // size and time
  const many = [];
  for (let i = 0; i < 20000; i++) many.push(['DTSTART:20150101T100000Z', 'UID:' + i, 'SUMMARY:old', 'RRULE:FREQ=DAILY;COUNT=2']);
  const t = Date.now();
  ok((await read(file(...many), NOW, 0)).length === 0 && Date.now() - t < 5000, 'twenty thousand old events');
});
