import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalUnits, fromUnits } from '../../src/shared/numbers.js';
import { datesToEvents, foldLine, holdsDates, readCalendar, readLocal, timeZoneLines, toInstant, toLocal, writeCalendar } from '../../src/shared/ics.js';
import { tools as social } from '../../src/tools/social.js';
import { tools as utilities } from '../../src/tools/utilities.js';
import { processorTime } from './processor-time.mjs';

process.env.TZ = 'America/New_York';
async function run(id, values = {}) {
  const tool = utilities[id] || social[id];
  const defaults = Object.fromEntries(tool.fields.map((field) => [field.id, field.type === 'files' ? undefined : field.value]));
  const result = await tool.run({ ...defaults, ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
}
const stats = async (id, values) => (await run(id, values)).stats;
const unfold = (text) => text.replaceAll('\r\n ', '').split('\r\n').slice(0, -1);
const fields = (text, name) => unfold(text).filter((line) => line.startsWith(name)).map((line) => line.slice(name.length).replace(/^:/, ''));

// ---- Time zones ----

// Clock changes from 2026 to 2030 in UTC with the new offset, from Python's zoneinfo.
const changes = {
  'America/New_York': '20260308T0700 -0400, 20261101T0600 -0500, 20270314T0700 -0400, 20271107T0600 -0500, 20280312T0700 -0400, 20281105T0600 -0500, 20290311T0700 -0400, 20291104T0600 -0500, 20300310T0700 -0400, 20301103T0600 -0500',
  'Europe/Berlin': '20260329T0100 +0200, 20261025T0100 +0100, 20270328T0100 +0200, 20271031T0100 +0100, 20280326T0100 +0200, 20281029T0100 +0100, 20290325T0100 +0200, 20291028T0100 +0100, 20300331T0100 +0200, 20301027T0100 +0100',
  'Australia/Sydney': '20260404T1600 +1000, 20261003T1600 +1100, 20270403T1600 +1000, 20271002T1600 +1100, 20280401T1600 +1000, 20280930T1600 +1100, 20290331T1600 +1000, 20291006T1600 +1100, 20300406T1600 +1000, 20301005T1600 +1100',
  'America/Santiago': '20260405T0300 -0400, 20260906T0400 -0300, 20270404T0300 -0400, 20270905T0400 -0300, 20280402T0300 -0400, 20280903T0400 -0300, 20290408T0300 -0400, 20290902T0400 -0300, 20300407T0300 -0400, 20300908T0400 -0300',
  'Australia/Lord_Howe': '20260404T1500 +1030, 20261003T1530 +1100, 20270403T1500 +1030, 20271002T1530 +1100, 20280401T1500 +1030, 20280930T1530 +1100, 20290331T1500 +1030, 20291006T1530 +1100, 20300406T1500 +1030, 20301005T1530 +1100',
  'Africa/Cairo': '20260423T2200 +0300, 20261029T2100 +0200, 20270429T2200 +0300, 20271028T2100 +0200, 20280427T2200 +0300, 20281026T2100 +0200, 20290426T2200 +0300, 20291025T2100 +0200, 20300425T2200 +0300, 20301031T2100 +0200',
  'America/Nuuk': '20260329T0100 -0100, 20261025T0100 -0200, 20270328T0100 -0100, 20271031T0100 -0200, 20280326T0100 -0100, 20281029T0100 -0200, 20290325T0100 -0100, 20291028T0100 -0200, 20300331T0100 -0100, 20301027T0100 -0200',
  'Asia/Kathmandu': '',
};
const local = (text) => Date.UTC(text.slice(0, 4), text.slice(4, 6) - 1, text.slice(6, 8), text.slice(9, 11), text.slice(11, 13));
const offset = (text) => (text[0] === '-' ? -1 : 1) * (text.slice(1, 3) * 60 + Number(text.slice(3, 5))) * 60000;
// Every clock change that the lines of a VTIMEZONE describe, worked out day by day.
function describedChanges(lines, from, until) {
  const found = [];
  for (const block of lines.join('\n').match(/BEGIN:(?:STANDARD|DAYLIGHT)[\s\S]*?END:/g)) {
    const value = (name) => block.match(new RegExp(`^${name}:(.*)$`, 'm'))?.[1];
    const start = local(value('DTSTART')), rule = Object.fromEntries((value('RRULE') || '').split(';').map((part) => part.split('=')));
    const times = [start, ...(value('RDATE')?.split(',').map(local) || [])];
    if (rule.FREQ) for (let time = start + 86400000; time < until; time += 86400000) {
      const date = new Date(time), day = date.getUTCDate(), length = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      const [, week, weekday] = /^(-?\d)?(\w\w)$/.exec(rule.BYDAY);
      if (date.getUTCMonth() + 1 !== Number(rule.BYMONTH) || ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][date.getUTCDay()] !== weekday) continue;
      if (week && (week === '-1' ? day <= length - 7 : Math.ceil(day / 7) !== Number(week))) continue;
      if (rule.BYMONTHDAY && !rule.BYMONTHDAY.split(',').includes(String(day))) continue;
      times.push(time);
    }
    for (const time of times) found.push([time - offset(value('TZOFFSETFROM')), value('TZOFFSETTO')]);
  }
  return found.sort(([a], [b]) => a - b).filter(([time]) => time >= from && time < until).map(([time, to]) => new Date(time).toISOString().slice(0, 16).replace(/[-:]/g, '') + ' ' + to).join(', ');
}
test('LK-256 the described clock changes are those of the zone, on both hemispheres', () => {
  for (const [zone, expected] of Object.entries(changes)) {
    const lines = timeZoneLines(zone, Date.UTC(2026, 0, 15, 9), Date.UTC(2026, 0, 1));
    assert.equal(describedChanges(lines, Date.UTC(2026, 0, 1), Date.UTC(2031, 0, 1)), expected, zone);
  }
  // Rules that changed: until 2006 the clocks of New York went forward in April.
  const lines = timeZoneLines('America/New_York', Date.UTC(2005, 0, 15), Date.UTC(2026, 0, 1));
  assert.equal(describedChanges(lines, Date.UTC(2005, 0, 1), Date.UTC(2008, 0, 1)), '20050403T0700 -0400, 20051030T0600 -0500, 20060402T0700 -0400, 20061029T0600 -0500, 20070311T0700 -0400, 20071104T0600 -0500');
});
test('LK-256 clock changes that are only days apart are all listed', () => {
  // Zones without a yearly rule. Their data differ between versions, so compare with those of this program.
  for (const zone of ['Asia/Gaza', 'Africa/Casablanca']) {
    const from = Date.UTC(2040, 0, 1), until = Date.UTC(2042, 0, 1), seen = [];
    for (let time = from, last = toLocal(from - 1800000, zone) - from + 1800000; time < until; time += 1800000) {
      const now = toLocal(time, zone) - time;
      if (now !== last) seen.push(new Date(time).toISOString().slice(0, 16).replace(/[-:]/g, '') + ' ' + (now < 0 ? '-' : '+') + new Date(Math.abs(now)).toISOString().slice(11, 16).replace(':', ''));
      last = now;
    }
    assert.equal(describedChanges(timeZoneLines(zone, Date.UTC(2026, 0, 15), Date.UTC(2026, 0, 1)), from, until), seen.join(', '), zone);
  }
});
test('LK-256 local times and moments', () => {
  const at = (text, zone) => new Date(toInstant(readLocal(text).local, zone)).toISOString().slice(0, 16);
  assert.equal(at('2026-01-31T21:00', 'America/New_York'), '2026-02-01T02:00');
  assert.equal(at('2026-07-31T21:00', 'America/New_York'), '2026-08-01T01:00');
  assert.equal(at('2026-03-08T02:30', 'America/New_York'), '2026-03-08T07:30', 'a time that the clock skips');
  assert.equal(at('2026-11-01T01:30', 'America/New_York'), '2026-11-01T05:30', 'the first of two');
  assert.equal(at('2026-04-05T01:45', 'Australia/Lord_Howe'), '2026-04-04T14:45');
  assert.equal(new Date(toLocal(Date.UTC(2026, 0, 1), 'Asia/Kathmandu')).toISOString().slice(0, 16), '2026-01-01T05:45');
});

// ---- Calendar files ----

test('LK-255 whole-day events end the day after the last day', async () => {
  const days = async (start, end) => { const { text } = await run('ics-generator', { start, end, allDay: true }); return [fields(text, 'DTSTART')[0], fields(text, 'DTEND')[0]]; };
  assert.deepEqual(await days('2026-07-01T09:00', '2026-07-04T10:00'), [';VALUE=DATE:20260701', ';VALUE=DATE:20260705']);
  assert.deepEqual(await days('2026-12-31T09:00', '2026-12-31T10:00'), [';VALUE=DATE:20261231', ';VALUE=DATE:20270101']);
  assert.deepEqual(await days('2028-02-28', '2028-02-28'), [';VALUE=DATE:20280228', ';VALUE=DATE:20280229']);
  await assert.rejects(days('2026-07-04T09:00', '2026-07-01T10:00'), /The end date is before the start date/);
  await assert.rejects(days('', '2026-07-01T10:00'), /Enter valid start and end dates/);
  await assert.rejects(days('2026-02-30', '2026-03-01'), /Enter valid start and end dates/);
});
test('LK-256 events that repeat name the time zone', async () => {
  const { text, note } = await run('ics-generator', { start: '2026-01-31T21:00', end: '2026-01-31T22:00', repeat: 'Monthly' });
  assert.deepEqual(fields(text, 'DTSTART;'), ['TZID=America/New_York:20260131T210000']);
  assert.deepEqual(fields(text, 'DTEND;'), ['TZID=America/New_York:20260131T220000']);
  assert.deepEqual(fields(text, 'TZID'), ['America/New_York']);
  assert.match(text, /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400/);
  assert.ok(text.indexOf('END:VTIMEZONE') < text.indexOf('BEGIN:VEVENT'));
  assert.match(note, /21:00 in the time zone America\/New_York.*skip months without a day 31/);
  const single = await run('ics-generator');
  assert.deepEqual(fields(single.text, 'DTSTART'), ['20260115T140000Z']);
  assert.ok(!single.text.includes('VTIMEZONE') && !single.note);
  const whole = await run('ics-generator', { allDay: true, repeat: 'Yearly' });
  assert.ok(!whole.text.includes('VTIMEZONE') && whole.text.includes('RRULE:FREQ=YEARLY'));
});
test('LK-943 long lines are folded by bytes between characters', async () => {
  for (const line of ['x'.repeat(62) + '🎉 party time', '🎉'.repeat(60), '日本語'.repeat(40), 'é'.repeat(200), 'x'.repeat(75), '']) {
    const parts = foldLine(line).split('\r\n');
    assert.ok(parts.every((part) => Buffer.byteLength(part) <= 75 && part.isWellFormed()), line);
    assert.equal(parts.map((part, i) => (i ? part.slice(1) : part)).join(''), line);
  }
  const { files } = await run('ics-generator', { title: '日本語'.repeat(20), description: 'x'.repeat(62) + '🎉 see you' });
  const text = await files[0].blob.text();
  assert.ok(!text.includes('\ufffd') && text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.equal(readCalendar(text)[0].description, 'x'.repeat(62) + '🎉 see you');
});
test('LK-944 impossible times are refused in words', async () => {
  await assert.rejects(run('ics-generator', { start: '' }), /Enter valid start and end times/);
  await assert.rejects(run('ics-generator', { end: '' }), /Enter valid start and end times/);
  for (const end of ['2026-01-15T08:00', '2026-01-15T09:00']) for (const repeat of ['None', 'Weekly']) await assert.rejects(run('ics-generator', { end, repeat }), /The end must be after the start/);
});
test('LK-678 text comes back as it was typed', async () => {
  const title = 'Lunch, then walk; bring \\ C:\\new', location = 'Room 1; Floor 2\nleft: "door"';
  const { text } = await run('ics-generator', { title, location, description: 'a\r\nb\\n' });
  assert.ok(text.includes('SUMMARY:Lunch\\, then walk\\; bring \\\\ C:\\\\new\r\n'));
  const [event] = readCalendar(text);
  assert.deepEqual([event.title, event.location, event.description], [title, location, 'a\nb\\n']);
  const { table } = await run('ics-parser', { input: text });
  assert.deepEqual(table.rows[0].slice(0, 4), [title, '20260115T140000Z', '20260115T150000Z', location]);
});
test('LK-678 alarms and quoted parameters', async () => {
  const input = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Budget review', 'DTSTART;TZID="(UTC+01:00) Amsterdam, Berlin":20260201T130000', 'DTEND;TZID=Europe/Berlin:20260201T140000',
    'LOCATION;ALTREP="http://x.test/r":Big room', 'BEGIN:VALARM', 'ACTION:EMAIL', 'SUMMARY:Reminder mail', 'END:VALARM', 'RRULE:FREQ=DAILY', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/New_York:20260307T120000', 'DURATION:PT24H', 'SUMMARY:Folded', '  title', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20260301', 'DURATION:P2D', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const { table, stats } = await run('ics-parser', { input });
  assert.equal(stats.Events, 3);
  assert.deepEqual(table.rows, [
    ['Budget review', '20260201T130000 ((UTC+01:00) Amsterdam, Berlin)', '20260201T140000 (Europe/Berlin)', 'Big room', 'FREQ=DAILY'],
    ['Folded title', '20260307T120000 (America/New_York)', '20260308T130000 (America/New_York)', '—', '—'],
    ['(untitled)', '20260301', '20260303', '—', '—'],
  ]);
  await assert.rejects(run('ics-parser', { input: 'hello' }), /No VEVENT entries/);
});
test('LK-678 zone names with a colon and no quotes', () => {
  const start = (line) => { const { value, zone } = readCalendar('BEGIN:VEVENT\n' + line)[0].start; return [value, zone]; };
  for (const zone of ['TZID=(UTC+01:00) Amsterdam', 'TZID="(UTC+01:00) Amsterdam"', 'TZID="(UTC+01:00) Amsterdam" ', 'VALUE=DATE-TIME;TZID=(UTC+01:00) Amsterdam', 'TZID=(UTC+01:00) Amsterdam;X=a:20250101']) {
    assert.deepEqual(start(`DTSTART;${zone}:20260201T130000`), ['20260201T130000', '(UTC+01:00) Amsterdam'], zone);
  }
  assert.deepEqual(start('DTSTART;TZID=(UTC-05:00) Eastern Time (US & Canada);VALUE=DATE:20260201'), ['20260201', '(UTC-05:00) Eastern Time (US & Canada)']);
  assert.deepEqual(start('dtstart:2026-02-01T13:00:00'), ['2026-02-01T13:00:00', '']);
  assert.deepEqual(start('DTSTART : 20260201T130000Z '), ['20260201T130000Z', '']);
  assert.equal(readCalendar('BEGIN:VEVENT\nSUMMARY;LANGUAGE=en:Trip: DTSTART:20260101')[0].title, 'Trip: DTSTART:20260101');
});
test('LK-678 a long run of one character does not slow down reading', async () => {
  const started = processorTime(), n = 100000;
  for (const line of ['X;A=b' + ' '.repeat(n), 'X;A="b"' + ' '.repeat(n), 'X' + ' '.repeat(n), 'DTSTART;A=b' + ' '.repeat(n), 'DTSTART;A=' + ':20260101 '.repeat(n / 10) + 'x', 'X' + ';A=b'.repeat(n / 4), 'X;A=' + '"'.repeat(n + 1), 'SUMMARY:a' + ' '.repeat(n) + 'b']) await run('ics-parser', { input: 'BEGIN:VEVENT\n' + line });
  assert.ok(processorTime() - started < 3000);
});
test('LK-930 the content calendar keeps punctuation and writes whole days', async () => {
  const { files } = await run('content-calendar', { input: '2026-12-31 | Blog | ok, then; go \\n on' });
  const text = await files[0].blob.text();
  assert.deepEqual([...fields(text, 'DTSTART'), ...fields(text, 'DTEND')], [';VALUE=DATE:20261231', ';VALUE=DATE:20270101']);
  assert.equal(readCalendar(text)[0].title, 'Blog: ok, then; go \\n on');
  await assert.rejects(run('content-calendar', { input: '2026-02-31 | X | idea' }), /2026-02-31 is not a date in the calendar/);
});
test('LK-315 time ranges and zones behind a date', () => {
  const read = (text) => { const { events: [{ start }], unzoned, shifted } = datesToEvents(text); return [start instanceof Date ? start.toISOString() : start, unzoned, shifted]; };
  const day = (time) => `2026-01-05T${time}`;
  for (const [text, time] of [
    ['January 5, 2026, 2:00 – 3:30 PM', '14:00:00'], ['2026-01-05 5:30-6:30 PM', '17:30:00'], ['2026-01-05 05:30-06:30 PM', '17:30:00'], ['1/5/2026 9:00 – 5:00 PM', '09:00:00'], ['1/5/2026 11:00 – 1:00 PM', '11:00:00'],
    ['1/5/2026 11:30–12:30 AM', '23:30:00'], ['1/5/2026 12:00 – 1:00 PM', '12:00:00'], ['1/5/2026 9:00 – 12:00 AM', '21:00:00'], ['1/5/2026 9:00 AM – 5:00 PM', '09:00:00'], ['1/5/2026 14:30 – 3:30 PM', '14:30:00'],
    ['1/5/2026 2-3 PM', '14:00:00'], ['1/5/2026 9 to 5 p.m.', '09:00:00'], ['1/5/2026 from 2 until 3:30 PM', '14:00:00'], ['1/5/2026 2 PM', '14:00:00'], ['1/5/2026 2 people', '09:00:00'],
    ['2026-01-05 10:30-11:00', '10:30:00'], ['2026-01-05 22:00 - 06:00', '22:00:00'], ['2026-01-05 10:30-05:00 PM', '10:30:00'], ['2026-01-05 10:30:00-11:30:00', '10:30:00'], ['1/5/2026 10:30 - 1/6/2026', '10:30:00'],
    ['1/5/2026 14:30 est tard', '14:30:00'], ['1/5/2026 2:30 pm cat food', '14:30:00'], ['1/5/2026 10:30 ESTIMATE', '10:30:00'], ['1/5/2026 10:30 INFO', '10:30:00'],
    ['1/5/2026 2:30 PM EST', '19:30:00.000Z'], ['1/5/2026 2:30 pm est', '19:30:00.000Z'], ['2026-01-05 14:30 (PDT)', '21:30:00.000Z'], ['Mon, 05 Jan 2026 14:30:00 CDT', '19:30:00.000Z'], ['2026-01-05T14:30:00 MST', '21:30:00.000Z'],
    ['1/5/2026 2:00 – 3:30 PM EST', '19:00:00.000Z'], ['1/5/2026 10:30-11:30 UTC', '10:30:00.000Z'], ['2026-01-05 04:30-05:30 -05:00', '09:30:00.000Z'],
    ['2026-01-05 10:30 -05:00', '15:30:00.000Z'], ['2026-01-05 10:30-05:00', '15:30:00.000Z'], ['2026-01-05 10:30 -0500', '15:30:00.000Z'], ['1/5/2026 02:30 PM -05:00', '19:30:00.000Z'],
    ['2026-01-05 14:30 UTC\u22125', '19:30:00.000Z'], ['2026-01-05 14:30 UTC +02:00', '12:30:00.000Z'],
  ]) assert.deepEqual(read(text), [day(time), undefined, undefined], text);
  // Zones without a fixed meaning are named, and so are offsets that could be the end of a time range.
  for (const text of ['1/5/2026 10:30 CET', '1/5/2026 10:30 am cet', '1/5/2026 10:30 Europe/Berlin', '1/5/2026 10:30 Pacific Standard Time', '2026-01-05 10:30-11:30 CET']) assert.deepEqual(read(text), [day('10:30:00'), text, undefined]);
  assert.deepEqual(read('2026-01-05 04:30 -05:00'), [day('09:30:00.000Z'), undefined, '2026-01-05 04:30 -05:00']);
  assert.deepEqual(read('2026-01-05 22:00-06:00'), ['2026-01-06T04:00:00.000Z', undefined, '2026-01-05 22:00-06:00']);
  assert.equal(datesToEvents('at 1/5/2026 2:00 – 3:30 PM EST on').events[0].title, 'Found in result: 1/5/2026 2:00 – 3:30 PM EST');
});
test('LK-315 LK-743 dates in a text', () => {
  const starts = (text) => datesToEvents(text).events.map(({ start }) => (start instanceof Date ? start.toISOString() : start));
  assert.deepEqual(starts('31/12/2026'), ['2026-12-31T09:00:00']);
  assert.deepEqual(starts('12/31/2026 and 01/02/2026'), ['2026-01-02T09:00:00', '2026-12-31T09:00:00']);
  assert.deepEqual(starts('31/12/2026 and 01/02/2026'), ['2026-02-01T09:00:00', '2026-12-31T09:00:00'], 'one date shows that the day comes first');
  assert.deepEqual(starts('2026-03-04T18:00:00Z, 2026-03-04 18:00:00 +02:00, 2026-03-04 18:00'), ['2026-03-04T16:00:00.000Z', '2026-03-04T18:00:00.000Z', '2026-03-04T18:00:00']);
  assert.deepEqual(starts('May 6, 2026; 3rd of March 2026; 5 Sept. 2026'), ['2026-03-03T09:00:00', '2026-05-06T09:00:00', '2026-09-05T09:00:00']);
  for (const [text, expected] of [
    ['2026-01-05 02:30 PM', '2026-01-05T14:30:00'], ['2026-01-05 10:30 PM', '2026-01-05T22:30:00'], ['2026-01-05 12:15 am', '2026-01-05T00:15:00'], ['2026-01-05 12:15 p.m.', '2026-01-05T12:15:00'],
    ['2026-01-05 02:30:00.000 PM', '2026-01-05T14:30:00'], ['2026-01-05 2:30pm', '2026-01-05T14:30:00'], ['2026-01-05 14:30 PM', '2026-01-05T14:30:00'], ['2026-01-05 10:30 amounts', '2026-01-05T10:30:00'],
    [new Date(2026, 0, 5, 14, 30).toLocaleString('en-US'), '2026-01-05T14:30:00'], ['31/12/2026, 14:30:00', '2026-12-31T14:30:00'], ['January 5, 2026 at 2:30 PM', '2026-01-05T14:30:00'], ['5 Jan 2026 10:30-11:30', '2026-01-05T10:30:00'],
    ['2026-01-05 02:30 PM UTC', '2026-01-05T14:30:00.000Z'], ['2026-01-05 02:30 PM +02:00', '2026-01-05T12:30:00.000Z'], ['2026-01-05 14:30 UTC+2', '2026-01-05T12:30:00.000Z'], ['2026-01-05 10:30 UTC-11:30 UTC', '2026-01-05T10:30:00.000Z'],
    ['Mon, 05 Jan 2026 14:30:00 GMT', '2026-01-05T14:30:00.000Z'], ['Mon Jan 05 2026 14:30:00 GMT-0500 (EST)', '2026-01-05T19:30:00.000Z'],
    ['1/5/2026 61:30', '2026-01-05T09:00:00'], ['1/5/2026 1:30:75', '2026-01-05T09:00:00'], ['January 5, 2026\n2:30 PM', '2026-01-05T09:00:00'],
  ]) assert.deepEqual(starts(text), [expected], text);
  assert.equal(datesToEvents('from 2026-01-05 02:30 PM on').events[0].title, 'Found in result: 2026-01-05 02:30 PM');
  assert.deepEqual(datesToEvents('2026-02-30 02:30 PM').skipped, ['2026-02-30 02:30 PM']);
  assert.deepEqual(datesToEvents('2026-02-30, 2026-13-45, 2026-01-05 25:00, 29/02/2027'), { events: [], skipped: ['2026-02-30', '2026-01-05 25:00', '29/02/2027'], unclear: undefined, unzoned: undefined, shifted: undefined, endless: undefined });
  assert.equal(datesToEvents('03/04/2026').unclear, '03/04/2026');
  assert.equal(datesToEvents('03/04/2026 31/12/2026').unclear, undefined);
  assert.deepEqual(['on 2026-02-30', 'no date', '1/2/26', 'May 6, 2026'].map(holdsDates), [false, false, true, true]);
  const many = datesToEvents(Array.from({ length: 28 }, (_, i) => `January ${i + 1}, 2026`).join('\n'));
  assert.equal(many.events.length, 28);
  const file = writeCalendar(many.events);
  assert.equal(fields(file, 'DTSTAMP').length, 28);
  assert.equal(new Set(fields(file, 'UID')).size, 28);
  assert.equal(fields(file, 'SUMMARY')[0], 'Found in result: January 1\\, 2026');
  assert.ok(!writeCalendar(datesToEvents('9999-12-31 23:59:59').events).includes('DTEND'));
});

// ---- Calculators ----

test('LK-133 inverse functions answer in degrees', async () => {
  for (const id of ['scientific-calculator', 'scientific-calculator-pro']) {
    const answer = async (input, degrees = true) => (await stats(id, { input, degrees })).Result;
    for (const [input, expected] of [['asin(0.5)', '30'], ['acos(0) + atan(1)', '135'], ['atan2(1, 1)', '45'], ['asin(sin(30))', '30'], ['sin(180)', '0'], ['sin(-30)', '-0.5'], ['cos(90)', '0'], ['cos(-120)', '-0.5'], ['tan(135)', '-1'], ['tan(60)', '1.73205080756888'], ['tan(-180)', '0'], ['tan(-45)', '-1'], ['sin(1)', '0.0174524064372835']]) assert.equal(await answer(input), expected, input);
    assert.equal(await answer('asin(0.5)', false), '0.523598775598299');
    assert.equal(await answer('1234567890123 + 1'), '1234567890124');
    await assert.rejects(answer('tan(90)'), /not defined/);
    for (const input of ['1/0', 'sqrt(-1)', 'sin(sqrt(-1))', 'cos(sqrt(-1))', 'tan(sqrt(-1))', 'tan(asin(2)) + 1', 'tan(1/0)', 'atan2(sqrt(-1), 1)']) {
      for (const degrees of [true, false]) await assert.rejects(answer(input, degrees), /no result/, input);
    }
    await assert.rejects(answer(' '), /Enter an expression/);
  }
});
test('LK-679 meeting windows across the date line', async () => {
  const rows = async (zoneA, zoneB, zoneC, values) => (await run('meeting-window-finder', { zoneA, zoneB, zoneC, date: '2026-02-10', ...values })).table?.rows;
  assert.deepEqual(await rows('America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney'), [['00:00–01:00 (+1 day) UTC', '16:00–17:00', '09:00–10:00 (+1 day)', '11:00–12:00 (+1 day)']]);
  assert.deepEqual(await rows('Asia/Tokyo', 'America/Los_Angeles', 'America/Los_Angeles'), [['00:00–01:00 UTC', '09:00–10:00', '16:00–17:00 (−1 day)', '16:00–17:00 (−1 day)']]);
  assert.deepEqual(await rows('Europe/London', 'Europe/Paris', 'Europe/Berlin'), [['09:00–16:00 UTC', '09:00–16:00', '10:00–17:00', '10:00–17:00']]);
  assert.deepEqual(await rows('UTC', 'UTC', 'UTC', { startHour: 0, endHour: 24 }), [['00:00–24:00 UTC', '00:00–24:00', '00:00–24:00', '00:00–24:00']]);
  assert.equal(await rows('Europe/London', 'America/New_York', 'Asia/Tokyo'), undefined);
  await assert.rejects(rows('UTC', 'UTC', 'UTC', { startHour: 17, endHour: 9 }), /end of the workday after its start/);
  await assert.rejects(rows('UTC', 'UTC', 'UTC', { date: '' }), /valid calendar date/);
});
test('LK-680 file sizes in GB and GiB', async () => {
  assert.deepEqual(await stats('bandwidth-calculator'), { 'File size (MB)': 16875, 'File size (GB)': 16.875, 'File size (GiB)': 15.716 });
});
test('LK-681 half sizes and XXL', async () => {
  const shoe = async (from, size) => Object.values(await stats('shoe-size-converter', { from, size })).join('|');
  assert.equal(await shoe('US', '10.5'), '10.5|9.5|44.5|27.4');
  assert.equal(await shoe('US', '6,5'), '6.5|6|39|24.5');
  assert.equal(await shoe('US', '7'), '7|6|40|25.0');
  assert.equal(await shoe('UK', '6'), '6.5 or 7|6|39 or 40|24.5 or 25.0');
  assert.equal(await shoe('CM', '26.25'), '9|8|42.5|26.4');
  for (const [from, size] of [['US', '11.5'], ['US', '12.5'], ['UK', '10.5'], ['EU', '38'], ['EU', '44.5']]) await shoe(from, size);
  await assert.rejects(shoe('US', '20'), /No US size "20" in the table.*US 5.5 to 13/);
  await assert.rejects(shoe('US', ''), /No US size/);
  for (const [size, expected] of [['XXL', '2XL'], ['xxxl', '3XL'], ['2XL', '2XL'], ['XL', 'XL']]) assert.equal((await stats('clothing-size-converter', { size })).US, expected);
});
test('LK-840 LK-945 paces', async () => {
  const pace = await stats('pace-calculator', { time: '3:00:00', distance: 42.195 }), splits = await stats('race-splits-generator', { minutes: 180 });
  assert.deepEqual([pace['Pace per km'], pace['Pace per mile'], splits['Pace per km']], ['00:04:16', '00:06:52', '04:16']);
  for (const values of [{ distance: 0 }, { distance: -5 }, { minutes: -5 }]) await assert.rejects(run('race-splits-generator', values), /above zero/);
  assert.ok(utilities['race-splits-generator'].fields.slice(0, 2).every(({ min }) => min > 0));
  await assert.rejects(run('race-splits-generator', { distance: 1e9 }), /at most 10,000 splits/);
});
test('LK-937 LK-938 rounding', async () => {
  assert.equal((await stats('percentage-change', { from: 3, to: 4 }))['Percent change'], '33.3333333333%');
  assert.equal((await stats('percentage-change', { from: 100, to: 100.1 }))['Percent change'], '0.1%');
  for (const [a, aCount, b, lower] of [[2.1, 3, 0.7, 'Equal'], [1.2, 3, 0.4, 'Equal'], [3.3, 3, 1.1, 'Equal'], [2, 3, 0.7, 'First'], [2.2, 3, 0.7, 'Second']]) assert.equal((await stats('unit-price', { a, aCount, b, bCount: 1 })).Lower, lower);
});
test('LK-939 quadratic equations', async () => {
  const solve = async (a, b, c) => Object.values(await stats('quadratic-solver', { a, b, c }));
  assert.deepEqual(await solve(0.1, 0.6, 0.9), [0, -3, -3]);
  assert.deepEqual(await solve(1, -1e8, 1), [9999999999999996, 1e8, 1e-8]);
  assert.deepEqual(await solve(1, 1e5, 1), [9999999996, -0.000010000000001, -99999.99999]);
  assert.deepEqual(await solve(1, -200000001, 1e16), [400000001, 100010000.500013, 99990000.499987]);
  assert.deepEqual(await solve(-1, 5, -6), [1, 2, 3]);
  assert.deepEqual(await solve(1, 0, 0), [0, 0, 0]);
  assert.deepEqual(await solve(1, 0, 4), [-16, '0 ± 2i']);
  assert.deepEqual(await solve(1, 2, 5), [-16, '-1 ± 2i']);
});
test('LK-940 fractions of any length', async () => {
  const add = async (a, op, b) => Object.values(await stats('fraction-calculator', { a, op, b }));
  assert.deepEqual(await add('1/100000007', '+', '1/100000037'), ['200000044/10000004400000259', 1.99999956e-8]);
  assert.deepEqual(await add('123456789/1000000', '×', '987654321/1000001'), ['121932631112635269/1000001000000', 121932.50918]);
  assert.deepEqual(await add('1/2', '−', '-2 / -3'), ['-1/6', -0.166666666667]);
  assert.deepEqual(await add('3', '÷', '-6/4'), ['-2/1', -2]);
  assert.deepEqual(await add('1' + '0'.repeat(400), '÷', '3' + '0'.repeat(400)), ['1/3', 0.333333333333]);
  await assert.rejects(add('1/0', '+', '1'), /must not be zero/);
  await assert.rejects(add('1', '÷', '0'), /Dividing by zero/);
});
test('LK-941 amounts with more than two decimals are rounded', async () => {
  const words = async (input, currency = 'USD') => { const { text, note } = await run('amount-in-words', { input, currency }); return [text, note]; };
  assert.deepEqual(await words('19.999'), ['twenty dollars and zero cents', 'Rounded to 20.00.']);
  assert.deepEqual(await words('0.994'), ['zero dollars and ninety-nine cents', 'Rounded to 0.99.']);
  assert.deepEqual(await words('-1.005', 'GBP'), ['minus one pound and one penny', 'Rounded to 1.01.']);
  assert.deepEqual(await words('-0.001'), ['zero dollars and zero cents', 'Rounded to 0.00.']);
  assert.deepEqual(await words('5.500'), ['five dollars and fifty cents', undefined]);
  assert.deepEqual(await words('9007199254740991.99', 'EUR'), ['nine quadrillion seven trillion one hundred ninety-nine billion two hundred fifty-four million seven hundred forty thousand nine hundred ninety-one euros and ninety-nine cents', undefined]);
  assert.equal((await run('number-to-words', { input: '19.999' })).text, 'nineteen point nine nine nine');
});
test('calculators keep the digits of whole numbers and refuse inputs without a result', async () => {
  assert.deepEqual(await stats('average-calculator', { input: '1700000000123, 1700000000125' }), { Count: 2, Mean: 1700000000124, Median: 1700000000124, Minimum: 1700000000123, Maximum: 1700000000125 });
  assert.equal((await stats('exponent-calculator', { base: 3, power: 40 })).Result, 12157665459056928801n);
  assert.deepEqual(await stats('modulo-calculator', { a: 0.3, b: 0.1 }), { Remainder: 0, Modulo: 0 });
  assert.deepEqual(await stats('modulo-calculator', { a: -17, b: -5 }), { Remainder: -2, Modulo: 3 });
  assert.equal((await stats('speed-converter', { value: 1, from: 'Knot', to: 'Kilometers per hour' }))['Kilometers per hour'], 1.852);
  assert.equal((await stats('sip-calculator', { monthly: 100, rate: 1e-13, years: 1 }))['Final balance'], 1200);
  for (const [id, values, message] of [
    ['exponent-calculator', { base: 10, power: 400 }, /no result/], ['exponent-calculator', { base: -8, power: 0.5 }, /no result/],
    ['logarithm-calculator', { base: 1 }, /base must not be 1/], ['gcd-lcm', { a: '1.5' }, /two whole numbers/], ['gcd-lcm', { a: '' }, /two whole numbers/],
    ['weighted-average', { weights: '0.1, 0.2, -0.3, 0' }, /add up to zero/], ['temperature-converter', { value: -300 }, /absolute zero/],
    ['mortgage-calculator', { principal: 1000, down: 2000 }, /down payment is larger/], ['tip-calculator', { people: 2.5 }, /whole number of people/],
    ['random-number', { min: 5, max: 1 }, /maximum at or above/], ['random-name', { input: ' ' }, /at least one name/], ['sleep-calculator', { time: '25:99' }, /00:00 to 23:59/],
    ['pace-calculator', { time: '0:00' }, /above zero/],
  ]) await assert.rejects(run(id, values), message, id);
});
test('relative times use the unit they round to, and dates stay below the year 10000', async () => {
  const from = async (seconds) => (await run('relative-time', { date: new Date(Date.now() + seconds * 1000).toISOString() })).text;
  assert.deepEqual([await from(23.8 * 3600), await from(-59.8), await from(-2 * 86400), await from(-600), await from(5 * 31557600)], ['tomorrow', '1 minute ago', '2 days ago', '10 minutes ago', 'in 5 years']);
  assert.deepEqual(await stats('add-days', { start: '2024-02-28', days: 2 }), { Date: '2024-03-01' });
  await assert.rejects(run('add-days', { start: '9999-12-31', days: 30 }), /outside the years/);
});
test('decimals as whole units', () => {
  assert.deepEqual(decimalUnits(0.1, -0.25, 3), { units: [10n, -25n, 300n], places: 2 });
  assert.deepEqual(decimalUnits(1e-7, 1.5e21), { units: [1n, 15000000000000000000000000000n], places: 7 });
  assert.equal(fromUnits(-25n, 2), -0.25);
  assert.equal(fromUnits(12n, -2), 1200);
});
