// Sorted columns with amounts of money, sizes and counts, and the end of a batch of files from a watched folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAmounts } from '../../src/shared/numbers.js';
import { sortedIndexes } from '../../src/shared/tables.js';
import { processorTime } from './processor-time.mjs';

const { watchFolder } = await import('../../src/shared/folder-watch.js').catch(() => ({}));
const sorted = (...cells) => sortedIndexes(cells).map((at) => cells[at]).join(' ');

test('B next to a currency sign or a decimal point stands for billions', () => {
  assert.equal(sorted('$1.2M', '$900K', '$3B'), '$900K $1.2M $3B');
  assert.equal(sorted('1.0B', '900M', '2.0B'), '900M 1.0B 2.0B');
  assert.equal(sorted('$1.2m', '$3b', '$900k', '$0', '$15'), '$0 $15 $900k $1.2m $3b');
  assert.equal(sorted('€3B', '€2T', '€900M'), '€900M €3B €2T');
  assert.equal(sorted('3B', '1,200.0M', '1.0B'), '1.0B 1,200.0M 3B');
});

// Every way of writing amounts, each from the smallest to the largest. `;` marks files with decimal commas.
const AMOUNTS = [
  // the sign in front, with every letter
  ['$0', '$15', '$900k', '$1.2m', '$3b', '$4t'], ['$900K', '$1.2M', '$3B', '$4T'], ['£900m', '£1.2bn', '£3bn'], ['$900 thousand', '$1.2 million', '$3 billion'],
  ['$900', '$1K', '$1.2K', '$5,000'], ['$ 900 K', '$ 1.2 M', '$ 3 B'], ['¥900M', '¥3B'], ['₹900K', '₹3M'],
  // the sign behind
  ['900K €', '1.5M €', '3B €'], ['900K€', '1.5M€', '3B€'], ['900 k€', '1.5 M€', '3 bn€'], ['900 €', '1.5 K €', '3 M €'],
  // US$ and other signs with letters, currency codes and words
  ['US$900K', 'US$1.2M', 'US$3B'], ['US$5', 'US$900', 'US$1,200', 'US$2K'], ['A$900K', 'A$1.2M'], ['R$ 900K', 'R$ 1.2M'], ['900K US$', '1.2M US$'],
  ['CHF 900K', 'CHF 1.2M', 'CHF 3B'], ['900K CHF', '1.2M CHF', '3 bn CHF'], ['CHF 900', "CHF 1'200", "CHF 12'000.50"], ['EUR 900K', 'EUR 1.2M'], ['900KEUR', '1.2MEUR'],
  ['$900K CAD', '$1.2M CAD', '$3B CAD'], ['$5 USD', '$1.2KUSD'], ['USD $900K', 'USD $1.2M', 'USD $3B'], ['USD -$1.2M', '-USD $900K', 'USD $5'], ['US $900K', 'US $5M'], ['900K US $', '5M US $'], ['kr 900K', 'kr 1.2M'], ['900 zł', '1.2K zł'], ['5 MXN', '10 MXN', '2K MXN'], ['5 TRY', '10 TRY'],
  // the decimal comma
  ['€900K', '€1,5M', '€3B'], ['900K €', '1,5M €', '3B €'], [';', '€900K', '€1,5M', '€3B'], [';', '€900K', '€1,250M', '€3M'], ['€900K', '€3M', '€1,250M'],
  ['900 Tsd. €', '1,5 Mio. €', '3 Mrd. €'], [';', '900 T€', '1.500 T€', '2 Mio. €'], ['900 TEUR', '1,5 MEUR'], ['900 k€', '1,5 M€', '3 Md€'], ['CHF 900', 'CHF 1.200,50', 'CHF 12.000,00'],
  // a line for whole francs
  ['CHF 900.–', "CHF 1'200.–", "CHF 12'000.50"], ['900.- CHF', '1200.- CHF'], ['€ 900,–', '€ 1.200,-', '€ 12.000,—'], ['900.–', "1'200.–"], ['-1200.– CHF', '-900.– CHF', '5.– CHF'],
  // spaces between thousands, also narrow ones
  ['900 €', '1 200 €', '12 000,50 €'], ['900 €', '1\u202f200 €', '12\u00a0000 €'], ['1 200 K €', '2 M €'], ['US$ 900', 'US$ 1 200'],
  // below zero
  ['-$3B', '($2B)', '-$900K', '$1M'], ['\u22123M €', '-900K €', '1M €'], ['-US$1.2M', '-US$900K', 'US$5'],
  ['-USD 10', '-USD 5', 'USD 3'], ['USD -10', 'USD -5'], ['USD \u221210', 'USD\u22125'], ['10- USD', '5- USD'], ['USD-10', 'USD-5', 'USD 3'],
  // more digits than a Number holds
  ['$12345678901234567', '$12345678901234568', '$12345678901234569'], ['-€12345678901234569', '-€12345678901234568', '€5K'], ['12345678901234567K €', '12345678901234568K €'],
  // several currencies in one column, and cells without one
  ['$900', '€1.2K', '£3K'], ['900', '$1.2K', '3K'],
];
test('amounts of money are sorted by value in every way of writing them', () => {
  for (const [first, ...rest] of AMOUNTS) {
    const comma = first === ';', cells = comma ? rest : [first, ...rest], mixed = [...cells.filter((_, at) => at % 2), ...cells.filter((_, at) => at % 2 === 0)];
    for (const start of [cells, cells.toReversed(), mixed]) assert.deepEqual(sortedIndexes(start, { marks: comma ? ',.' : '' }).map((at) => start[at]), cells);
    assert.deepEqual(sortedIndexes(mixed, { marks: comma ? ',.' : '', descending: true }).map((at) => mixed[at]), cells.toReversed());
  }
});

test('ticket and part numbers whose letters are also a currency code are sorted by number', () => {
  for (const code of ['TOP', 'ALL', 'CUP', 'TRY', 'PEN', 'MOP', 'BAM', 'COP', 'GEL', 'CAD', 'EUR']) {
    for (const write of [(n) => `${code}-${n}`, (n) => `${n}-${code}`, (n) => `${code} - ${n}`, (n) => `${code}\u2011${n}`, (n) => `${code}-${n}M`, (n) => `${n}K-${code}`]) {
      const cells = [1, 2, 10, 99, 101].map(write);
      assert.deepEqual(sortedIndexes(cells.toReversed()), [4, 3, 2, 1, 0], cells.join(' '));
    }
  }
  assert.equal(sorted('kr-10', 'kr-9'), 'kr-9 kr-10');
});

test('amounts with a sign and a code, a country before the sign, and a line for whole francs are read', () => {
  const read = (cells, options) => readAmounts(cells, options).map(({ value, problem }) => value ?? problem);
  assert.deepEqual(read(['USD $1,200.50', '$5 USD', 'USD -$5', 'US $5', '5 US $']), ['1200.50', '5', '-5', '5', '5']);
  assert.deepEqual(read(['CHF 900.–', "1'200.-", '-5.—', '(7.--)', '12.50-', '12-']), ['900', '1200', '-5', '-7', '-12.50', '-12']);
  assert.deepEqual(read(['€ 1.200,–', '1.250']), ['1200.00', '1250']);
  assert.deepEqual(read(['5 USD EUR', 'TAX $5', '5.-7', '5.---']), Array(4).fill('unreadable'));
  assert.deepEqual(read(['5 USD', '$5'], { plain: true }), ['unreadable', 'unreadable']);
});

test('sizes and counts can have a decimal comma as well', () => {
  assert.equal(sorted('1,5 MB', '900 KB', '2 GB', '10,5 MB'), '900 KB 1,5 MB 10,5 MB 2 GB');
  assert.equal(sorted('1,5B', '900M', '2,0B'), '900M 1,5B 2,0B');
  assert.equal(sorted('1,200 KB', '900 KB', '2 MB'), '900 KB 1,200 KB 2 MB');
});

test('text with letters and digits that is no amount keeps its order', () => {
  for (const cells of [['item 9', 'item 10'], ['5K run', '10K run'], ['3 TOPS', '20 TOPS'], ['$5/mo', '$10/mo'], ['2 m', '5 m', '10 m'], ['DR 2', 'DR 10'], ['A1 €', 'A2 €']]) assert.equal(sorted(...cells.toReversed()), cells.join(' '));
  const long = '$' + '1 '.repeat(100000), start = processorTime();
  sortedIndexes([long, '$5']);
  assert.ok(processorTime() - start < 1000, 'a long text takes too long');
});

test('B in lists of file sizes still stands for bytes', () => {
  assert.equal(sorted('1.2M', '900K', '700B', '0B'), '0B 700B 900K 1.2M');
  assert.equal(sorted('1.0K', '700B', '3M'), '700B 1.0K 3M');
  assert.equal(sorted('1.5 KB', '700 B', '2 MB'), '700 B 1.5 KB 2 MB');
  assert.equal(sorted('3K', '1,200B', '900B'), '900B 1,200B 3K', 'a comma groups the digits');
  assert.equal(sorted('700.0B', '1.5KiB', '900.0B'), '700.0B 900.0B 1.5KiB');
});

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function until(look, what) {
  for (const end = Date.now() + 30000; !look(); await pause(5)) assert.ok(Date.now() < end, what);
}
function folderOf(names) {
  const files = new Set(names);
  return { files, async* values() { for (const name of [...files]) yield { kind: 'file', name, getFile: async () => ({ name, size: 1, lastModified: 1 }) }; } };
}

test('the end of every batch is reported, whether its last file was handled, skipped or deleted', async () => {
  const folder = folderOf([]), events = [];
  let busy = false;
  const watcher = await watchFolder(folder, {
    every: 10, mayOpen: () => !busy, onSkip: (names) => events.push('skipped ' + names), onEnd: () => events.push('end'),
    async open([file]) { events.push(file.name); await pause(5); return file.name === 'left' ? { done: [], failed: [file] } : { done: [file] }; },
  });
  const batch = () => { const seen = events.filter((event, at) => event !== 'end' || events[at - 1] !== 'end').join(' '); events.length = 0; return seen; };
  try {
    folder.files.add('a').add('b');
    await until(() => events.includes('b') && events.at(-1) === 'end', 'no end after two files');
    assert.match(batch(), /^(?:end )?a b end$/);
    folder.files.add('left');
    await until(() => events.some((event) => event.startsWith('skipped')) && events.at(-1) === 'end', 'no end after a skipped file');
    assert.match(batch(), /^(?:end )?left left left skipped left end$/);
    busy = true;
    folder.files.add('gone');
    await until(() => watcher.waiting, 'the file does not wait');
    events.length = 0;
    await pause(50);
    assert.deepEqual(events, [], 'a batch does not end while its files wait');
    folder.files.delete('gone');
    await until(() => events.includes('end'), 'no end after a deleted file');
    assert.equal(batch(), 'end');
  } finally { watcher.stop(); }
});

test('nothing is reported or opened after stop()', async () => {
  const folder = folderOf([]), events = [];
  let finish;
  const watcher = await watchFolder(folder, {
    every: 5, onSkip: (names) => events.push(...names), onEnd: () => events.push('end'), onWait: () => events.push('waits'),
    open: ([file]) => { events.push(file.name); return new Promise((resolve) => { finish = () => resolve({ done: [file] }); }); },
  });
  folder.files.add('a').add('b');
  await until(() => finish, 'the first file is not opened');
  events.length = 0;
  watcher.stop();
  finish();
  await pause(40);
  assert.deepEqual(events, []);
});
