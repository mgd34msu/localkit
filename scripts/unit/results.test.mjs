import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resultText } from '../../src/shared/results.js';
import { sortedIndexes, tableMarkup, tableText } from '../../src/shared/tables.js';
import { tools as dataTools } from '../../src/tools/data.js';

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
// Processor time, because the elapsed time says more about what else the computer is doing.
test('LK-317 sorting 100,000 rows is quick', () => {
  const cells = Array.from({ length: 100000 }, (_, i) => String((i * 7919) % 100000).replace(/\B(?=\d{3}$)/, ',') + '.5');
  const start = process.cpuUsage();
  const order = sortedIndexes(cells);
  const { user, system } = process.cpuUsage(start), used = (user + system) / 1000;
  assert.ok(used < 4000, used + ' ms');
  assert.equal(cells[order[0]], '0.5');
  assert.equal(cells[order.at(-1)], '99,999.5');
});
