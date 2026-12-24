import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const NEW_YORK = { context: { timezoneId: 'America/New_York' } };
const lines = (bytes) => String(bytes).replaceAll('\r\n ', '').split('\r\n');
const shown = async (session, tool, values, key) => (await session.runTool(tool, values)).stats[key];
const checks = [];
const check = (tool, name, run) => checks.push({ tool, name, run });

// Presses 'Export dates (.ics)' below a result and returns the file and the notice.
async function exportDates(session, input) {
  await session.runTool('text-cleaner', { input });
  const [file] = await Promise.all([session.page.waitForEvent('download'), session.page.locator('[data-action="ics-export"]').click()]);
  return { text: await readFile(await file.path(), 'utf8'), notice: await session.page.locator('#notice').textContent() };
}

check('scientific-calculator', 'LK-133 inverse functions answer in degrees', async ({ open }) => {
  const session = await open();
  for (const tool of ['scientific-calculator', 'scientific-calculator-pro']) assert.equal(await shown(session, tool, { input: 'asin(0.5) + atan2(1, 1)', degrees: true }, 'Result'), '75');
  // 1.1.0 shows NaN here.
  for (const tool of ['scientific-calculator', 'scientific-calculator-pro']) assert.match((await session.runTool(tool, { input: 'tan(sqrt(-1))', degrees: true })).error || '', /has no result/);
});
check('ics-generator', 'LK-255 a whole-day event from 1 to 4 July ends on the 5th', async ({ open }) => {
  const { files } = await (await open()).runTool('ics-generator', { start: '2026-07-01T09:00', end: '2026-07-04T10:00', allDay: true });
  const text = lines(files[0].bytes);
  assert.ok(text.includes('DTSTART;VALUE=DATE:20260701') && text.includes('DTEND;VALUE=DATE:20260705'));
});
check('ics-generator', 'LK-256 a repeating event keeps its local time in the time zone of the browser, also over plain HTTP', async ({ open }) => {
  const { files, content } = await (await open({ ...NEW_YORK, plainHttp: true })).runTool('ics-generator', { start: '2026-01-15T09:00', end: '2026-01-15T10:00', repeat: 'Weekly' });
  const text = lines(files[0].bytes);
  for (const line of ['TZID:America/New_York', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'DTSTART;TZID=America/New_York:20260115T090000', 'DTEND;TZID=America/New_York:20260115T100000', 'RRULE:FREQ=WEEKLY']) assert.ok(text.includes(line), line);
  assert.match(content, /Repeats at 09:00 in the time zone America\/New_York/);
});
check('ics-generator', 'LK-943 an emoji where a line is folded stays whole', async ({ open }) => {
  const { files } = await (await open()).runTool('ics-generator', { title: '日本語'.repeat(20), description: 'x'.repeat(62) + '🎉 party' });
  assert.ok(String(files[0].bytes).split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(lines(files[0].bytes).includes('DESCRIPTION:' + 'x'.repeat(62) + '🎉 party'));
});
check('ics-generator', 'LK-944 an end before the start and an empty start are refused', async ({ open }) => {
  const session = await open();
  assert.match((await session.runTool('ics-generator', { start: '2026-01-15T12:00', end: '2026-01-15T11:00' })).error || '', /The end must be after the start/);
  assert.match((await session.runTool('ics-generator', { start: '' })).error || '', /Enter valid start and end times/);
});
check('ics-parser', 'LK-678 titles without backslashes, no alarm titles, time zones beside the times', async ({ open }) => {
  const input = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Lunch\\, then walk\nDTSTART;TZID="(UTC-05:00) Eastern Time (US & Canada)":20260115T120000\nDTEND;TZID=America/New_York:20260115T130000\nBEGIN:VALARM\nSUMMARY:Reminder mail\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR';
  const session = await open(), { table } = await session.runTool('ics-parser', { input });
  assert.deepEqual(table[0].slice(0, 3), ['Lunch, then walk', '20260115T120000 ((UTC-05:00) Eastern Time (US & Canada))', '20260115T130000 (America/New_York)']);
  const unquoted = await session.runTool('ics-parser', { input: 'BEGIN:VEVENT\nDTSTART;TZID=(UTC+01:00) Amsterdam:20260201T130000\nEND:VEVENT' });
  assert.equal(unquoted.table[0][1], '20260201T130000 ((UTC+01:00) Amsterdam)');
});
check('text-cleaner', 'LK-315 LK-743 exported dates are the dates of the result', async ({ open }) => {
  const session = await open(NEW_YORK);
  const { text, notice } = await exportDates(session, 'January 5, 2026 and 31/12/2026 and 2026-02-30 and 2026-03-04T18:00:00Z');
  const found = lines(text);
  assert.deepEqual(found.filter((line) => line.startsWith('DTSTART')), ['DTSTART:20260105T090000', 'DTSTART:20260304T180000Z', 'DTSTART:20261231T090000']);
  assert.equal(found.filter((line) => /^DTSTAMP:\d{8}T\d{6}Z$/.test(line)).length, 3);
  assert.ok(found.includes('SUMMARY:Found in result: January 5\\, 2026'));
  assert.match(notice, /Exported 3 date\(s\).*2026-02-30/);
  // 1/6/2026, 2:30:00 PM is what browsers write, with a narrow space in front of PM.
  const afternoon = await exportDates(session, '2026-01-05 02:30 PM and 1/6/2026, 2:30:00\u202fPM');
  assert.deepEqual(lines(afternoon.text).filter((line) => /^DT(START|END)/.test(line)), ['DTSTART:20260105T143000', 'DTEND:20260105T153000', 'DTSTART:20260106T143000', 'DTEND:20260106T153000']);
  const zoned = await exportDates(session, 'January 5, 2026, 2:00 – 3:30 PM\n2026-01-06 5:30-6:30 PM\n1/7/2026 2:30 PM EST\n2026-01-08 10:30 -05:00\n2026-01-09 10:30 CET\n2026-01-10 04:30 -05:00');
  assert.deepEqual(lines(zoned.text).filter((line) => line.startsWith('DTSTART')).map((line) => line.slice(8)), ['20260105T140000', '20260106T173000', '20260107T193000Z', '20260108T153000Z', '20260109T103000', '20260110T093000Z']);
  assert.match(zoned.notice, /2026-01-09 10:30 CET were taken as local time.*2026-01-10 04:30 -05:00 were read as one time/);
  await session.page.waitForTimeout(5000);
  assert.ok(await session.page.locator('#notice').isVisible(), 'a long notice stays long enough to read it');
  const many = await exportDates(session, Array.from({ length: 28 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`).join('\n'));
  assert.equal(many.text.split('BEGIN:VEVENT').length - 1, 28);
  await session.runTool('text-cleaner', { input: 'only 2026-02-30' });
  assert.equal(await session.page.locator('[data-action="ics-export"]').isVisible(), false);
});
check('content-calendar', 'LK-930 exported plans last one day and keep commas', async ({ open }) => {
  const { files } = await (await open()).runTool('content-calendar', { input: '2026-03-01 | Blog | ok, then; go' });
  const text = lines(files[0].bytes);
  for (const line of ['DTSTART;VALUE=DATE:20260301', 'DTEND;VALUE=DATE:20260302', 'SUMMARY:Blog: ok\\, then\\; go']) assert.ok(text.includes(line), line);
});
check('meeting-window-finder', 'LK-679 Los Angeles and Tokyo overlap on different dates', async ({ open }) => {
  const { table } = await (await open()).runTool('meeting-window-finder', { zoneA: 'America/Los_Angeles', zoneB: 'Asia/Tokyo', zoneC: 'Asia/Tokyo', date: '2026-02-10' });
  assert.deepEqual(table, [['00:00–01:00 (+1 day) UTC', '16:00–17:00', '09:00–10:00 (+1 day)', '09:00–10:00 (+1 day)']]);
});
check('bandwidth-calculator', 'LK-680 LK-681 LK-840 file sizes, shoe and clothing sizes, paces', async ({ open }) => {
  const session = await open();
  assert.equal(await shown(session, 'bandwidth-calculator', {}, 'File size (GB)'), '16.875');
  assert.equal(await shown(session, 'shoe-size-converter', { size: '10.5' }, 'EU'), '44.5');
  assert.equal(await shown(session, 'clothing-size-converter', { size: 'XXL' }, 'US'), '2XL');
  assert.equal(await shown(session, 'pace-calculator', { time: '3:00:00', distance: 42.195 }, 'Pace per km'), '00:04:16');
});
check('qr-label-sheet', 'LK-682 eight labels in a row stay on the page', async ({ open }) => {
  const session = await open();
  const { files } = await session.runTool('qr-label-sheet', { input: 'a\nb\nc\nd\ne\nf\ng\nh', columns: 8, caption: 'Shelf' });
  const { PDFDocument, PDFRawStream, decodePDFRawStream } = await import('pdf-lib');
  const document = await PDFDocument.load(files[0].bytes), [page] = document.getPages();
  const content = page.node.Contents(), streams = content instanceof PDFRawStream ? [content] : content.asArray().map((ref) => document.context.lookup(ref));
  const drawn = streams.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')).join('\n');
  // pdf-lib moves to a picture's corner, then sets its size: "1 0 0 1 x y cm ... w 0 0 h 0 0 cm ... Do".
  const places = [...drawn.matchAll(/1 0 0 1 ([\d.]+) [\d.]+ cm\s+1 0 0 1 0 0 cm\s+([\d.]+) 0 0 [\d.]+ 0 0 cm/g)].map(([, x, width]) => Number(x) + Number(width));
  assert.equal(places.length, 8, drawn.slice(0, 200));
  assert.ok(Math.max(...places) <= page.getWidth() - 36, places.join(' '));
});
check('percentage-change', 'LK-937 LK-938 LK-939 LK-940 rounding, equal prices, double roots, long fractions', async ({ open }) => {
  const session = await open();
  assert.equal(await shown(session, 'percentage-change', { from: 3, to: 4 }, 'Percent change'), '33.3333333333%');
  assert.equal(await shown(session, 'unit-price', { a: 2.1, aCount: 3, b: 0.7, bCount: 1 }, 'Lower'), 'Equal');
  assert.equal(await shown(session, 'quadratic-solver', { a: 0.1, b: 0.6, c: 0.9 }, 'First root'), '-3');
  assert.equal(await shown(session, 'fraction-calculator', { a: '1/100000007', b: '1/100000037' }, 'Fraction'), '200000044/10000004400000259');
});
check('amount-in-words', 'LK-941 a third decimal is rounded and the result says so', async ({ open }) => {
  const { text, content } = await (await open()).runTool('amount-in-words', { input: '19.999' });
  assert.equal(text, 'twenty dollars and zero cents');
  assert.match(content, /Rounded to 20\.00/);
});
check('vcard-qr', 'LK-942 colons and quotes in a contact stay as typed', async ({ open }) => {
  const session = await open();
  const { files } = await session.runTool('vcard-qr', { name: 'John "JJ" Doe', org: 'Acme: Labs, Inc.' });
  const { text } = await session.runTool('qr-scanner', { files: { name: 'code.png', mimeType: 'image/png', buffer: files[0].bytes } });
  assert.match(text, /FN:John "JJ" Doe\r?\nORG:Acme: Labs\\, Inc\./);
});
check('race-splits-generator', 'LK-945 a distance of zero is refused by the form', async ({ open }) => {
  const session = await open(), page = await session.openTool('race-splits-generator');
  for (const value of ['0', '-5']) {
    await page.locator('#tool-form [name="distance"]').fill(value);
    assert.equal(await page.locator('#tool-form').evaluate((form) => form.checkValidity()), false, value);
  }
  await page.locator('#tool-form #run').click();
  assert.doesNotMatch(await page.locator('#result').textContent(), /Infinity|NaN|-1:/);
});

export { checks };
