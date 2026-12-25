import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fittingText, writeNames } from '../../src/shared/chart-names.js';
import { compareNow } from '../../src/shared/diff.js';
import { readDates } from '../../src/shared/extract-values.js';
import { anyDate, dateText, handover, resultText, standsInColumns } from '../../src/shared/results.js';
import { sortedIndexes, tableMarkup, tableText } from '../../src/shared/tables.js';
import { tools as dataTools } from '../../src/tools/data.js';
import { processorTime } from './processor-time.mjs';

const sorted = (cells, options) => sortedIndexes(cells, { dayFirst: false, ...options }).map((i) => cells[i]);
// Each list is in the right order. Sorting it from another order has to give the same list again.
const inOrder = (cells, options) => {
  const mixed = [...cells.filter((_, i) => i % 2), ...cells.filter((_, i) => i % 2 === 0).reverse()];
  assert.deepEqual(sorted(mixed, options), cells);
  assert.deepEqual(sorted(mixed, { ...options, descending: true }), [...cells].reverse());
};

test('LK-317 columns are sorted by value', () => {
  inOrder(['-10', '-5', '1.25', '1.5', '3', '10']);
  inOrder(['850', '999', '1,250', '10,000']);
  inOrder(['$1.25', '$1.5', '$9', '$10', '$1,200.00']);
  inOrder(['-10%', '-5%', '3%', '12%']);
  inOrder(['0', '0.05', '20%', '0.5']);
  inOrder(['20 B', '900 KB', '1.5 MB', '2 MB', '1 GB']);
  inOrder(['500 kbps', '2 Mbps', '1.5 Gbps']);
  inOrder(['80 ms', '1.5 s', '3 min', '1 h']);
  inOrder(['-5 °C', '1.25 °C', '1.5 °C', '10 °C']);
  inOrder(['04:59', '59:59', '1:02:03']);
  inOrder(['0,25', '0,5', '3', '1.250,75']);
  inOrder(['9007199254740992', '9007199254740993', '9007199254740994']);
});
test('LK-317 a 0 without a unit and the short sizes of du and ls -lh', () => {
  inOrder(['0', '900 KB', '20 MB', '1.5 GB']);
  inOrder(['0', '512', '4.0K', '900K', '20M', '1.5G']);
  inOrder(['0', '128Mi', '1Gi']);
  inOrder(['0', '80 ms', '1.5 s']);
  inOrder(['-5 °C', '0', '10 °C']);
  inOrder(['0', '3 apples', '12 apples']);
  // Other numbers without a unit could mean anything, so these stay text.
  inOrder(['3 MB', '5', '20 KB']);
});
test('LK-317 times with AM and PM', () => {
  inOrder(['12:15 AM', '9:30 AM', '1:00 PM']);
  inOrder(['12 am', '1 am', '11 a.m.', '12 p.m.', '9 pm']);
  inOrder(['12:00:05 AM', '1:02:03AM', '1:02 PM', '1:02:03\u202fPM']);
  inOrder(['9:30', '9:45 AM', '13:00', '1:15 PM']);
});
test('LK-317 durations are sorted by length, also with m for minutes and with several units in a cell', () => {
  inOrder(['45s', '30m', '1h', '2h']);
  inOrder(['0', '80ms', '45s', '30m', '2h', '3d']);
  inOrder(['45s', '30m', '1h30m', '2h', '5d12h']);
  inOrder(['50m 10s', '1h 05m', '1h 30m', '2h']);
  inOrder(['30 minutes', '1 hour', '1 hour, 5 minutes', '2 hours', '1 day', '10 days']);
  inOrder(['-2h', '-30m', '\u22125 s', '1e-3 s', '5 ms', '1,250 ms', '1.5 h']);
  inOrder(['4m', '30m', '100m']);
  // Without hours or seconds an m can be metres or months, and units in the wrong order are no duration.
  inOrder(['3d', '4m', '30d']);
  inOrder(['1 km', '5 m', '20 cm']);
  inOrder(['2h', '5m 3h', '30s']);
  inOrder(['1h 30', '2h', '45s']);
});
test('LK-317 dates are sorted by time', () => {
  inOrder(['03/02/2024', '12/01/2025', '01/15/2026']);
  inOrder(['11/30/2024', '02/10/2025', '01/05/2026']);
  inOrder(['30/11/2024', '10/02/2025', '05/01/2026']);
  inOrder(['02/03/2024', '01/04/2024'], { dayFirst: true });
  inOrder(['30.11.2024', '1.2.2025', '15.1.2026']);
  inOrder(['1/2/99', '1/5/26']);
  inOrder(['Nov 30, 2024', 'Feb 1, 2025', 'January 5, 2026']);
  inOrder(['30 Nov 2024', '1 Feb 2025', '05-Jan-2026']);
  inOrder(['1/5/2026 9:30 AM', '1/5/2026 12:15 PM', '1/5/2026 1:00 PM']);
  inOrder(['2026-01-05T09:00:00+02:00', '2026-01-05T08:00:00Z', '2026-01-05T08:00:00.5Z']);
  inOrder(['Mon, 05 Jan 2026 10:00:00 GMT', 'Fri, 04 Dec 2026 10:00:00 GMT']);
});
test('LK-317 text, codes and mixed columns keep their natural order', () => {
  inOrder(['item 1', 'item 9', 'item 10']);
  inOrder(['1.2', '1.2.3', '1.10']);
  inOrder(['10.0.0.9', '10.0.0.10', '10.0.1.1']);
  inOrder(['02/30/2024', '03/40/2024', '12/01/2023']);
  // The letters are also a code for a currency.
  for (const codes of [['TOP.1', 'TOP.2', 'TOP.10'], ['CAD.99', 'CAD.101'], ['ALL.7', 'ALL.12', 'ALL.100'], ['TOP,1', 'TOP,2', 'TOP,10'], ['TOP 1.1', 'TOP 1.2', 'TOP 1.10', 'TOP 2.1'], ['TOP 1', 'TOP 2 m', 'TOP 3'], ['TOP.1', 'TOP.2 m', 'TOP.10'], ['CAD.1', 'CAD.2 b', 'CAD.10']]) inOrder(codes);
  for (const amounts of [['Rs.5', 'Rs.20', 'Rs.100'], ['Fr.5', 'Fr.20'], ['USD .50', 'USD 2', 'USD 10'], ['CAD 1.25', 'CAD 1.5', 'CAD 1,000.00'], ['TOP 900.00', 'TOP 1,000.00']]) inOrder(amounts);
  assert.deepEqual(sorted(['5', 'total', '', '40', 'n/a', '-1']), ['-1', '5', '40', 'total', '', 'n/a']);
  assert.deepEqual(sorted(['5', 'total', '', '40', 'n/a', '-1'], { descending: true }), ['40', '5', '-1', 'total', '', 'n/a']);
  assert.deepEqual(sortedIndexes(['2', '1', '2', '1']), [1, 3, 0, 2]);
  assert.deepEqual(sortedIndexes([]), []);
  assert.deepEqual(sorted([undefined, null, 'b', 'a']).slice(2), ['a', 'b']);
});
test('LK-317 the sort field of the CSV tools orders the exported file the same way', async () => {
  for (const id of ['csv-studio', 'csv-sort-filter', 'csv-cleaner']) {
    const run = async (cells, options) => (await dataTools[id].run({ input: 'v;k\n' + cells.map((cell) => cell + ';x').join('\n'), delimiter: 'Auto', sort: 'v', ...options })).text.split('\n').slice(1).map((line) => line.split(';')[0]);
    assert.deepEqual(await run(['2 MB', '500 B', '30 KB']), ['500 B', '30 KB', '2 MB']);
    assert.deepEqual(await run(['5%', '-20%', '-3%'], { reverse: true }), ['5%', '-3%', '-20%']);
    assert.deepEqual(await run(['12/01/2025', '01/15/2026', '03/20/2024']), ['03/20/2024', '12/01/2025', '01/15/2026']);
    assert.deepEqual(await run(['0,5', '1,250', '0,25']), ['0,25', '0,5', '1,250']);
  }
});

const difficult = [['line A\nline B', '5', 'x'], ['has\ttab', '"quoted"', 'say "hi"'], ['', '', ''], ['a\r\nb', ' space ', "it's"], ['5" pipe', '=1+1', '"']];
test('LK-312 tables with line breaks, tabs and quotes read back the same with Python', { skip: spawnSync('python3', ['--version']).status !== 0 }, () => {
  const read = (text) => JSON.parse(spawnSync('python3', ['-c', 'import csv,io,json,sys; print(json.dumps(list(csv.reader(io.StringIO(sys.stdin.buffer.read().decode(), newline=""), delimiter="\\t"))))'], { input: text }).stdout);
  assert.deepEqual(read(resultText({ text: undefined, table: { headers: ['a\nb', 'c', 'd'], rows: difficult } })), [['a\nb', 'c', 'd'], ...difficult]);
  assert.deepEqual(read(tableText(['one'], [['x'], [''], ['y']])), [['one'], ['x'], [''], ['y']]);
});
test('LK-312 only cells that need them get quotes', () => {
  assert.equal(tableText(['n', 'q'], [['a b', 5], [null, 'say "hi"']]), 'n\tq\na b\t5\n\tsay "hi"');
  assert.equal(tableText(['n', 'q'], [['x\ny', undefined]]), 'n\tq\n"x\ny"\t');
  assert.equal(tableMarkup(['<b>'], [['x\ny']]), '<table><thead><tr><th>&lt;b&gt;</th></tr></thead><tbody><tr><td>x<br style="mso-data-placement:same-cell">y</td></tr></tbody></table>');
});
test('LK-046 LK-462 a text or tree without a value is not a result', () => {
  assert.equal(resultText({ text: undefined, table: { headers: ['a'], rows: [['1']] } }), 'a\n1');
  assert.equal(resultText({ text: undefined, tree: undefined }), null);
});
test('LK-317 sorting 100,000 rows is quick', () => {
  const cells = Array.from({ length: 100000 }, (_, i) => String((i * 7919) % 100000).replace(/\B(?=\d{3}$)/, ',') + '.5');
  const start = processorTime();
  const order = sortedIndexes(cells);
  const used = processorTime() - start;
  assert.ok(used < 4000, used + ' ms');
  assert.equal(cells[order[0]], '0.5');
  assert.equal(cells[order.at(-1)], '99,999.5');
});

// What Git prints for the same two files, without its headers.
function gitDiff(before, after, ...options) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-diff-'));
  try {
    for (const [name, text] of [['a', before], ['b', after]]) writeFileSync(join(folder, name), text);
    const { stdout } = spawnSync('git', ['diff', '--no-index', '--no-color', '-U9999', ...options, 'a', 'b'], { cwd: folder, encoding: 'utf8' });
    return stdout.split('\n').slice(5, -1).filter((line) => !line.startsWith('\\ No newline')).join('\n');
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
test('a comparison is copied and passed on in the notation of Git, not as its two counters', async () => {
  const compared = async (before, after, mode) => resultText({ stats: { Added: 1, Removed: 1 }, diff: (await compareNow(before, after, { mode })).parts });
  const before = 'Dear Ada,\nPay 100 euros by Monday.\n\nThanks\nLin\n', after = 'Dear Ada,\nPay 250 euros by Friday.\n\nThanks\nMany greetings\nLin\n';
  assert.equal(await compared(before, after, 'Lines'), ' Dear Ada,\n-Pay 100 euros by Monday.\n+Pay 250 euros by Friday.\n \n Thanks\n+Many greetings\n Lin');
  assert.equal(await compared(before, after, 'Lines'), gitDiff(before, after));
  assert.equal(await compared(before.trimEnd(), after.trimEnd(), 'Lines'), gitDiff(before, after));
  const sentence = ['Pay 100 euros by Monday.', 'Pay 250 euros by Friday.'];
  assert.equal(await compared(...sentence, 'Words'), 'Pay [-100-]{+250+} euros by [-Monday-]{+Friday+}.');
  assert.equal(await compared(...sentence, 'Words'), gitDiff(...sentence.map((text) => text + '\n'), '--word-diff=plain', '--word-diff-regex=[0-9A-Za-z]+'));
  assert.equal(await compared('cat', 'cut', 'Characters'), 'c[-a-]{+u+}t');
  // One line for another, a text that only grows, and texts without a difference.
  assert.equal(await compared('one', 'two', 'Lines'), '-one\n+two');
  assert.equal(await compared('', 'two\nthree', 'Lines'), '+two\n+three');
  assert.equal(await compared('one\ntwo', 'one\ntwo', 'Lines'), 'one\ntwo');
  assert.equal(resultText({ diff: [], stats: { Added: 0 } }), '');
});

test('dates in a tree are copied as the photo states them, not in UTC', () => {
  const taken = new Date(2024, 6, 14, 18, 22, 5), exposure = { Make: 'Canon', DateTimeOriginal: taken, list: [taken, 2n ** 60n], none: null };
  assert.equal(resultText({ tree: exposure }), '{\n  "Make": "Canon",\n  "DateTimeOriginal": "2024-07-14 18:22:05",\n  "list": [\n    "2024-07-14 18:22:05",\n    1152921504606846976\n  ],\n  "none": null\n}');
  assert.equal(exposure.DateTimeOriginal, taken);
  assert.equal(dateText(new Date(NaN)), 'Invalid date');
});

test('tools that unpack or convert files hand over their content, not the list of them', async () => {
  const { tools } = await import('../../src/tools/files.js'), { packageFiles } = await import('../../src/tools/files.js');
  const item = (name, text) => ({ name, blob: new Blob([text]) });
  const run = async (id, packed, values = {}) => handover(await tools[id].run({ files: [new File([packed.blob], packed.name)], password: '', filter: '', extract: true, ...values }, { progress() {} }));
  const two = await packageFiles([item('docs/letter.txt', 'Dear Ada'), item('data.json', '{"a":1}')], 'mixed');
  assert.equal((await run('zip-tool', two)).text, 'Dear Ada\n{"a":1}');
  assert.equal((await run('zip-tool', two, { filter: 'json' })).text, '{"a":1}');
  // Without unpacking, the list is the result.
  assert.match((await run('zip-browser', two, { extract: false })).text, /^Entry\tBytes.*\ndocs\/letter\.txt\t8/);
  // More than five files come as one ZIP file.
  const many = await run('zip-tool', await packageFiles(Array.from({ length: 7 }, (_, i) => item(`${i}.txt`, `text ${i}`)), 'many'));
  assert.equal(many.text, 'text 0\ntext 1\ntext 2\ntext 3\ntext 4\ntext 5\ntext 6');
  assert.deepEqual(many.files.map(({ name }) => name), ['extracted.zip']);
  // Pictures have no text, and their names are not what the next tool expects.
  assert.equal((await run('zip-tool', await packageFiles([item('a.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]))], 'pictures'))).text, null);
  // The files have other names than the entries of the archive, when Windows would not accept those.
  const zip = await import('@zip.js/zip.js');
  const packed = async (names) => {
    const writer = new zip.ZipWriter(new zip.BlobWriter());
    for (const name of names) await writer.add(name, new zip.TextReader('text of ' + name), { useWebWorkers: false });
    return { name: 'odd.zip', blob: await writer.close() };
  };
  for (const name of ['a:b?.txt', 'dir\\letter.txt', 'dir/con|trol.txt']) assert.equal((await run('zip-tool', await packed([name]))).text, 'text of ' + name);
  const six = await run('zip-tool', await packed(Array.from({ length: 6 }, (_, i) => `f/${i}:.txt`)));
  assert.deepEqual([six.text.split('\n').length, six.text.split('\n')[5], six.files[0].name], [6, 'text of f/5:.txt', 'extracted.zip']);
  // Tools that rename files hand over the old and new names, also when some names stay the same.
  const named = (name) => new File(['text of ' + name], name);
  for (const [id, values, names, renamed] of [
    ['batch-rename', { letterCase: 'Lowercase' }, ['Bob.txt', 'ada.txt'], 'Renamed\nBob.txt\tbob.txt\nada.txt\tada.txt'], ['filename-sanitizer', { mode: 'Windows-safe' }, ['report.txt', 'a b?.txt'], 'Sanitized\nreport.txt\treport.txt\na b?.txt\ta b_.txt'],
  ]) assert.equal((await handover(await tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...values, files: names.map(named) }, { progress() {} }))).text, 'Original\t' + renamed);
  // A table that is about something else is passed on as before.
  const table = { headers: ['Name', 'Hours'], rows: [['Ada', 3]] };
  assert.equal((await handover({ table, files: [item('summary.csv', 'Name,Hours\nAda,3')] })).text, 'Name\tHours\nAda\t3');
  assert.equal((await handover({ table, files: [two] })).text, 'Name\tHours\nAda\t3');
});

test('files keep the date of their archive when they go to the next tool', async () => {
  const { tools } = await import('../../src/tools/files.js'), at = Date.UTC(2021, 4, 6, 0, 8, 10), before = Date.now();
  const one = (file) => handover({ files: [file] }).then(({ files }) => files[0].lastModified);
  const blob = new Blob(['x'], { type: 'text/plain' });
  assert.equal(await one({ name: 'a.txt', blob, time: at }), at);
  assert.equal(await one({ name: 'a.txt', blob, time: 0 }), 0);
  assert.equal(await one({ name: 'b.txt', blob: new File([blob], 'a.txt', { lastModified: at }) }), at);
  assert.equal(await one(new File(['x'], 'a.txt', { lastModified: at })), at);
  for (const time of [undefined, null, NaN, Infinity, '2021']) assert.ok(await one({ name: 'a.txt', blob, time }) >= before, String(time));
  // From an archive through the next tool into another archive.
  const progress = { progress() {} };
  const { files: [tar] } = await tools['tar-tool'].run({ mode: 'Create', gzip: true, name: 'letters', files: [new File(['Ada'], 'letter.txt', { lastModified: at })] }, progress);
  const { files } = await handover(await tools['tar-browser'].run({ files: [new File([tar.blob], tar.name)], filter: '', extract: true }, progress));
  assert.deepEqual(files.map(({ name, lastModified }) => [name, lastModified]), [['letter.txt', at]]);
  const packed = await tools['zip-create'].run({ files, folder: [], name: 'again', password: '' }, progress);
  const { files: [again] } = await handover(await tools['zip-tool'].run({ files: [new File([packed.files[0].blob], 'again.zip')], password: '', filter: '', extract: true }, progress));
  assert.equal(again.lastModified, at);
});

// Stands in for the 2D context of a canvas: every letter is 8 pixels wide.
const paper = (width = 720) => ({ canvas: { width }, written: [], measureText: (text) => ({ width: text.length * 8 }), fillText(text, x, y) { this.written.push({ text, x, y }); } });
test('names under a chart are whole or marked as cut, and different ones look different', () => {
  const names = (list) => { const ctx = paper(); writeNames(ctx, list, { left: 60, step: 625 / list.length, y: 300 }); return ctx.written.map(({ text }) => text); };
  const days = (count) => Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10));
  assert.deepEqual(names(days(5)), days(5));
  for (const count of [9, 12, 31, 365, 20000]) {
    const all = days(count), shown = names(all);
    assert.ok(shown.length >= 4 && shown.every((name) => all.includes(name)) && new Set(shown).size === shown.length, `${count}: ${shown}`);
  }
  assert.deepEqual(names(['Q1', 'Q2', 'Q3', 'Q4']), ['Q1', 'Q2', 'Q3', 'Q4']);
  assert.deepEqual(names(['North America', 'South America', 'Europe', 'Africa', 'Asia', 'Oceania', 'Antarctica']), ['North Ame…', 'South Ame…', 'Europe', 'Africa', 'Asia', 'Oceania', 'Antarctica']);
  // Cut names that would look the same get more room, so only every second one is there.
  assert.deepEqual(names(['north', 'south', 'west', 'east', 'sea', 'hills'].map((name) => 'Customer number ' + name)), ['Customer number north', 'Customer number west', 'Customer number sea']);
  // Nothing leaves the picture.
  const ctx = paper();
  writeNames(ctx, Array.from({ length: 40 }, (_, i) => `2026-01-05 10:00 to ${i}`), { left: 60, step: 625 / 40, y: 300 });
  assert.ok(ctx.written.length > 1 && ctx.written.every(({ text, x }) => x - text.length * 4 >= 0 && x + text.length * 4 <= 720), JSON.stringify(ctx.written));
  assert.equal(fittingText(paper(), 'a  long\nname', 56), 'a long…');
  assert.equal(fittingText(paper(), 'abc', 2), '');
});

test('texts whose lines stand in columns are told from others', () => {
  for (const text of [
    '00000000  48 65 6c 6c 6f                                    |Hello|',
    '00000000  48 65 6c 6c 6f 20 c3 a9  20 30 31 32 33 34 35 36  |Hello .. 0123456|\n00000010  37 38 39                                          |789|',
    '+------+-------+\n| name | score |\n+------+-------+\n| Ada  | 8     |\n+------+-------+',
    '| a | b |\n| - | - |\n| 1 | 2 |', 'NAME      READY   AGE\nweb-1     1/1     5d\ndatabase  0/1     12h', '┌───┬───┐\n│ 1 │ 2 │\n└───┴───┘',
  ]) assert.ok(standsInColumns(text), text);
  for (const text of [
    '', 'one line with a | in it', 'A sentence.  Another one.', '{\n  "a": 1,\n  "b": {\n    "c": "a long text"\n  }\n}', 'Dear Ada,\n\nthe parcel arrived.  Thank you.\nMany greetings', 'a\tb\n1\t2',
    'deadbeefdeadbeefdeadbeefdeadbeef', 'const total = a + b;\nconst other = some(a) + c;\nreturn total;', '|', '   ',
  ]) assert.ok(!standsInColumns(text), text);
});
test('hex dumps of other programs and of any length stand in columns, numbers and notes that look like one do not', async () => {
  const { tools } = await import('../../src/tools/devkit.js');
  for (const [input, perLine] of [['H', 16], ['Hello', 16], ['x'.repeat(33), 16], ['x'.repeat(100), 64], ['abc', 1], ['be ef be ef be ef', 16]]) {
    const { text } = await tools['hexdump-viewer'].run({ input, mode: 'Text bytes', perLine });
    assert.ok(standsInColumns(text), text);
  }
  for (const text of [
    '00000000: 4865 6c6c 6f                             Hello', '00000000: 3031 3233 3435 3637 3839 6162 6364 6566  0123456789abcdef',
    '0000000 7b0a 2020 226e 616d 6522 3a20 226c 6f63\n0000010 616c 6b69 7422 2c0a\n0000018', '0000000 6548 6c6c 006f\n0000005',
    '00000000  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|\n*\n00000040  61 62                                             |ab|\n00000042',
    '000000 7b 0a 20 20\r\n000004 22 6e 61 6d\r\n000008 65',
  ]) assert.ok(standsInColumns(text), text);
  const note = 'We met in the office and spoke about the plan for the next year. '.repeat(4);
  for (const text of [
    '1000000 2000 3000 4500 '.repeat(30).trim(), '20261224 10 30 ' + note, `20261224 10 30 ${note}\n20261225 11 15 ${note}\n20261226 12 00 ${note}`,
    `20261224 10  ${note}\n20261225 11  ${note}`, '030123456 78 90 12, ' + note,
    // One long line of digits was too much for the first pattern.
    '0'.repeat(1e7),
  ]) assert.ok(!standsInColumns(text), text.slice(0, 100));
});
test('pictures made of characters stand in columns, Braille and Morse text does not', async () => {
  const { tools } = await import('../../src/tools/devkit.js'), { tools: words } = await import('../../src/tools/text.js'), { tools: developer } = await import('../../src/tools/developer.js');
  for (const input of ['HELLO', 'I', 'EEEE EEEE', 'AB\nCD EF\nGG']) for (const mode of ['Blocks', 'Hashes']) {
    const { text } = await tools['ascii-art'].run({ input, mode });
    assert.ok(standsInColumns(text), text);
  }
  const rows = (palette, columns) => Array.from({ length: 30 }, (_, y) => Array.from({ length: columns }, (_, x) => palette[(x * y) % palette.length]).join('')).join('\n');
  assert.ok(standsInColumns(rows(' .:-=+*#%@', 80)) && standsInColumns(rows('\u2800\u2807\u28ff', 100) + '\n'));
  // A picture in one shade
  assert.ok(standsInColumns(Array(30).fill('@'.repeat(80)).join('\n')));
  for (const [tool, mode] of [[words['braille-translator'], 'Text to Braille'], [developer['morse-code'], 'Encode']]) {
    const made = await tool.run({ mode, input: 'The first sentence of a longer text\nAnother one that follows it here\nand the end' }), text = made.text ?? made;
    assert.ok(text.length > 80 && !/[a-z]/i.test(text) && !standsInColumns(text), text);
  }
  assert.ok(!standsInColumns('A'.repeat(64) + '\n' + 'B'.repeat(64)));
});
test('lists, letters and logs with two spaces in them break, tables with long cells do not', () => {
  const words = (count) => 'the quick brown fox jumps over the lazy dog and runs away '.repeat(count).trim();
  const list = (mark) => [8, 9, 10, 11].map((n) => `${mark(n)}${n} ${words(1)}`).join('\n');
  for (const text of [
    list((n) => n + '.  '), list((n) => (n + '.').padEnd(5)), list(() => '*  '), list((n) => `  (${'abcd'[n - 8]})  `), `From:  ${words(4)}\nText:  ${words(6)}`,
    Array.from({ length: 20 }, (_, i) => `2026-12-25 10:00:${10 + i}  ${i % 2 ? 'INFO ' : 'ERROR'}  ${i} ${words(3)}`).join('\n'),
    `A sentence that stands here.  ${words(3)}.  And one more.\n`.repeat(5), 'We write C++ and C.\nIt is a + b.',
  ]) assert.ok(!standsInColumns(text), text.slice(0, 200));
  for (const text of [
    '  --all      Show all files\n  --output   Write the result to this file\n  -v         Say more', ' id | name \n----+------\n  1 | Ada\n  2 | Lin',
    `+${'-'.repeat(240)}+\n| ${words(3).padEnd(239)}|\n| ${words(4).padEnd(239)}|\n+${'-'.repeat(240)}+`, ` id | name | note\n----+------+-----\n  1 | Ada  | ${words(4)}\n  2 | Lin  | ${words(5)}`,
    'NAME      READY   AGE\r\nweb-1     1/1     5d\r\ndatabase  0/1     12h',
  ]) assert.ok(standsInColumns(text), text.slice(0, 200));
});
test('looking for columns takes little time for long texts', () => {
  const start = processorTime();
  for (const text of [' '.repeat(1e7), '0000 '.repeat(2e6), Array.from({ length: 500 }, (_, i) => 'a  '.repeat(330) + i).join('\n'), Array.from({ length: 500 }, (_, i) => '|'.repeat(990) + i).join('\n'),
    Array.from({ length: 500 }, (_, i) => (i * 64).toString(16).padStart(8, '0') + '  ' + '41 '.repeat(64) + ' '.repeat(120) + 'y'.repeat(64)).join('\n')]) standsInColumns(text);
  const used = processorTime() - start;
  assert.ok(used < 3000, used + ' ms');
});

test('the quick test for the calendar button lets every form of a date through that is read', () => {
  const forms = ['2026-12-24', '2026-12-24T10:30:00Z', '12/24/2026', '1/2/26', '24-12-2026', '24-12-26', 'December 24, 2026', 'Dec. 24th 2026', 'Sept 5 2026', '24 December 2026', '24th of December, 2026', '1er mars 2026', '1º de enero de 2027', '3:e juni 2026',
    '24.12.2026', '24. 12. 2026', '24.\u00a012.\u202f2026', '3. Januar 2027', '3.Januar 2027', '3 de enero de 2027', '3 de enero del 2027', '2026/12/24', '2026.12.24', '5 stycznia 2024r.', '3. fe\u0301vr. 2027'];
  for (const text of forms) {
    assert.equal(readDates(text).dates.length, 1, text);
    assert.ok(anyDate.test(`Due ${text}, please`), text);
  }
  // The names of the months as the browser writes them in the languages that are read.
  let read = 0;
  for (const language of ['en', 'de', 'de-AT', 'da', 'nb', 'sv', 'nl', 'fr', 'it', 'es', 'pt', 'pl']) for (const month of ['long', 'short', 'numeric', '2-digit']) for (let i = 0; i < 12; i++) {
    const written = new Intl.DateTimeFormat(language, { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, i, 24)));
    for (const text of [written, written.normalize('NFD'), written.toUpperCase()]) if (readDates(text).dates.length) { read++; assert.ok(anyDate.test(text), `${language}: ${text}`); }
  }
  assert.ok(read > 1200, String(read));
  for (const text of ['no date', '3 of 2024 rows', 'version 10.0.19041', '192.168.100.200', '12 boxes 2024', '1.2.3', '']) assert.ok(!anyDate.test(text), text);
});
test('the quick test for a date takes time in proportion to the length of the text', () => {
  const time = (text) => { const start = processorTime(); assert.ok(!anyDate.test(text)); return processorTime() - start; };
  for (const make of [(n) => '5' + ' '.repeat(n) + 'x', (n) => '3 m' + 'a'.repeat(n), (n) => '12. '.repeat(n), (n) => '3 maart '.repeat(n), (n) => 'May 5 '.repeat(n)]) {
    const [short, long] = [200000, 1600000].map((n) => time(make(n)));
    assert.ok(long < Math.max(short, 20) * 24, `${short} and ${long} ms`);
  }
});
