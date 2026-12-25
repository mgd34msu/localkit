// Data Studio and the tools that open the same files: one reader for dates and times, decimal commas, SQL and clean-ups.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { brotliCompressSync, constants } from 'node:zlib';
import ExcelJS from 'exceljs';
import { brotliReader } from '../../src/shared/brotli.js';
import { strokeLine } from '../../src/shared/chart-line.js';
import { dayOrder, readMoment } from '../../src/shared/dates.js';
import { readSeparated } from '../../src/shared/delimited.js';
import { arrowColumns, cellText, duckProblem, loadFiles, loadTable, stayLocal } from '../../src/shared/duck-tables.js';
import { createCalculator, keepUsed, moveReferences, removing, sortNumbers, takeFormulas } from '../../src/shared/formulas.js';
import { decimalMarks, readColumn, withPoint } from '../../src/shared/numbers.js';
import { otherNumbers, resultTexts, sheetColumns, textHint } from '../../src/shared/sheet-sql.js';
import { readWorkbook, shownNumber, typedRows, writeWorkbook } from '../../src/shared/sheets.js';
import { columnNames, jsonRecords, readTable, recordsText } from '../../src/shared/table-files.js';
import { sortedIndexes } from '../../src/shared/tables.js';
import { tools as dataTools } from '../../src/tools/data.js';
import { processorTime } from './processor-time.mjs';

globalThis.XMLHttpRequest = class { open(method, url) { throw new Error('A request to ' + url); } };
const duckFile = name => fileURLToPath(new URL('../../node_modules/@duckdb/duckdb-wasm/dist/' + name, import.meta.url));
const duck = createRequire(import.meta.url)(duckFile('duckdb-node-blocking.cjs'));
let made;
/** DuckDB as in the browser, but in this process: { query, register, drop } with nothing in it. */
async function engine() {
  made ??= duck.createDuckDB({ mvp: { mainModule: duckFile('duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: duckFile('duckdb-eh.wasm'), mainWorker: '' } }, new duck.VoidLogger(), duck.NODE_RUNTIME).then(async db => { await db.instantiate(() => {}); return db; });
  const db = await made;
  db.reset();
  db.open({});
  const connection = db.connect();
  const query = async sql => {
    const table = connection.query(sql), values = arrowColumns(table);
    return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => values.map(column => column[i])) };
  };
  await stayLocal(query);
  return { query, register: async (name, bytes) => db.registerFileBuffer(name, bytes), drop: async name => db.dropFile(name) };
}
const file = (name, text) => new File([text], name);
const sheet = (rows, marks) => createCalculator(rows, rows[0].length, marks);
const inStudio = (texts, options) => { const own = sheet(texts.map(text => [text])); return sortedIndexes(texts, { numbers: sortNumbers(own.column(0)), dayFirst: false, ...options }).map(i => texts[i]); };

test('dates and times are read in every common way, as LibreOffice reads them', () => {
  // The days are those that LibreOffice 26.8 gives for a CSV file, in its settings for the USA, Germany and Great Britain.
  for (const [text, dayFirst, iso, number] of [
    ['9:30', null, '09:30:00', 9.5 / 24], ['09:30', null, '09:30:00', 9.5 / 24], ['30:15', null, '30:15:00', 30.25 / 24], ['30:15:20', null, '30:15:20'], ['-08:15', null, '-08:15:00', -8.25 / 24], ['10:11:12.5', null, '10:11:12.5'],
    ['9:30 AM', null, '09:30:00', 9.5 / 24], ['1 PM', null, '13:00:00', 13 / 24], ['12:05 a.m.', null, '00:05:00'],
    ['2024-03-05', null, '2024-03-05', 45356], ['2024-3-5', null, '2024-03-05', 45356], ['2024-03-05 9:30', null, '2024-03-05 09:30:00', 45356 + 9.5 / 24], ['2024-03-05T10:00', null, '2024-03-05 10:00:00'], ['2024/3/5', null, '2024-03-05'],
    ['2024-03-05T10:00:00Z', null, '2024-03-05 10:00:00'], ['2024-03-05T10:00:00+01:00', null, '2024-03-05 09:00:00'],
    ['3/5/2024', false, '2024-03-05', 45356], ['3/5/2024', true, '2024-05-03', 45415], ['1/2/24', false, '2024-01-02', 45293], ['05.03.2024', true, '2024-03-05', 45356], ['3/5/2024 9:30 PM', false, '2024-03-05 21:30:00'],
    ['5 Mar 2024', null, '2024-03-05', 45356], ['March 5, 2024', null, '2024-03-05', 45356], ['05-Jan-2026', null, '2026-01-05'], ['Mon, 05 Jan 2026 10:00:00 GMT', null, '2026-01-05 10:00:00'], ['1850-05-01', null, '1850-05-01', -18140],
  ]) {
    const read = readMoment(text, dayFirst);
    assert.equal(read?.iso, iso, text);
    if (number !== undefined) assert.ok(Math.abs(read.number - number) < 1e-9, `${text}: ${read.number}`);
  }
  for (const text of ['007:30', '2024-02-30', '13/13/2024', '10.0.0.9', '1.2.3', '1.2.24', 'Marketing 5, 2024', '24 May', '2024-03-05 25:00', 'at 9:30', '9:3', '9:75', '12', '1.5', '', 'item 9', '12 pcs', '555-1234']) assert.equal(readMoment(text, true), null, text);
  assert.deepEqual([['3/5/2024', '13/5/2024'], ['3/5/2024', '5/13/2024'], ['5/13/2024', '13/5/2024'], ['3.5.2024'], ['3/5/2024']].map(cells => [dayOrder(cells, true), dayOrder(cells, false)]), [[true, true], [false, false], [null, null], [true, true], [true, false]]);
});
test('formulas, sorting and SQL use the same dates and times', () => {
  const texts = [['10:15', '2024-03-05 10:30'], ['9:30', '2024-03-05 9:30'], ['8:05', '2024-03-04T12:00:00'], ['=SUM(A1:A2)', '=B1-B2'], ['=A1-A2', '=MAX(B1:B3)'], ['=A3', '=B3+1']], own = sheet(texts);
  assert.deepEqual([3, 4, 5].map(r => [own.shown(r, 0), own.shown(r, 1)]), [['19:45', '0.0416666666666667'], ['00:45', '2024-03-05 10:30'], ['8:05', '2024-03-05 12:00']]);
  const columns = sheetColumns(['t', 'd'], c => own.column(c).slice(0, 3), own.shown);
  assert.deepEqual(columns.map(({ type, values }) => [type.sql, values]), [['TIME', ['10:15:00', '09:30:00', '08:05:00']], ['TIMESTAMP', ['2024-03-05 10:30:00', '2024-03-05 09:30:00', '2024-03-04 12:00:00']]]);
  assert.deepEqual(sheetColumns(['d'], sheet([['05.03.2024'], ['12.01.2024'], ['']]).column, r => ['05.03.2024', '12.01.2024', ''][r])[0].values, ['2024-03-05', '2024-01-12', null]);
  // One cell decides for its column, also when it is typed later.
  const later = sheet([['3/5/2024'], ['4/5/2024']]);
  const before = later.value(0, 0).iso;
  later.edited([['3/5/2024'], [before === '2024-03-05' ? '14/5/2024' : '5/14/2024']], 1, 0);
  assert.notEqual(later.value(0, 0).iso, before);
});
test('Data Studio and the CSV tools sort the same columns the same way', () => {
  for (const cells of [
    ['01.12.2023', '12.01.2024', '05.03.2024'], ['10/20/2023', '12/1/2023', '3/5/2024'], ['1 Dec 2023', 'Jan 12, 2024', '5 Mar 2024'], ['9:30 AM', '10:15 AM', '1:00 PM'], ['8:05', '9:30', '10:15'],
    ['900 KB', '1.5 MB', '2 MB', '1 GB'], ['45s', '30m', '1h', '2h'], ['2024-03-04 9:00', '2024-03-04 12:00', '2024-03-05 9:30', '2024-03-05 10:30'], ['8:05', '09:30:15', '10:15:00'],
  ]) {
    const mixed = [...cells].reverse();
    assert.deepEqual([inStudio(mixed), inStudio(cells, { descending: true })], [cells, mixed]);
    assert.deepEqual([sortedIndexes(mixed, { dayFirst: false }).map(i => mixed[i]), sortedIndexes(cells, { dayFirst: false, descending: true }).map(i => cells[i])], [cells, mixed]);
  }
  assert.deepEqual(inStudio(['x', '3/5/2024', '=1/0', '', '12/1/2023', '4']).slice(0, 3), ['4', '12/1/2023', '3/5/2024']);
});
test('an Excel file holds dates as dates that look the same', async () => {
  const rows = [['9:30', '3/5/2024', '05.03.2024 9:30', '5 Mar 2024', '1 PM'], ['10:15', '3/15/2024', '06.03.2024 10:00', '15 Mar 2024', '2 PM'], ['1850-05-01', '', '2024-03-05T10:00:00Z', '=B1', '']];
  const own = sheet(rows), workbook = await new ExcelJS.Workbook().xlsx.load(await writeWorkbook([{ name: 'a', headers: [...'abcde'], rows }])), cells = workbook.worksheets[0];
  assert.deepEqual([...'ABCDE'].map(c => cells.getCell(c + 2)).map(({ value, numFmt }) => [value instanceof Date ? value.toISOString().slice(0, 16) : value, numFmt.replaceAll('\\', '')]),
    [['1899-12-30T09:30', 'h:mm'], ['2024-03-05T00:00', 'm/d/yyyy'], ['2024-03-05T09:30', 'dd.mm.yyyy h:mm'], ['2024-03-05T00:00', '[$-409]d mmm yyyy'], ['1899-12-30T13:00', 'h AM/PM']]);
  // Excel has no such day and no time zone, so these stay text, and a formula with them is written as its result.
  assert.deepEqual([cells.getCell('A4').value, cells.getCell('C4').value], ['1850-05-01', '2024-03-05T10:00:00Z']);
  assert.equal(sheet([['1850-05-01', '=A1+1']]).countsCodes(0, 1), true);
  assert.equal(own.shown(2, 3), '3/5/2024');
});
test('a file with semicolons says once how its numbers are written', () => {
  for (const [cells, marks] of [[['1,250', '2,500'], ',.'], [['1,250', '2.5'], ','], [['1,250', '1,234.50'], ''], [['0,5', '1.250'], ',.'], [['2.5', '3'], ''], [['Smith, Ann', '7'], ''], [['12,5 %', '1.234.567,80 €'], ',.'], [['1,250', '05.03.2024'], ',.']]) assert.equal(decimalMarks(cells.map(cell => [cell])), marks, cells.join());
  for (const [text, both, comma] of [['1,250', '1.250', '1.250'], ['1.250', '1250', '1.250'], ['1.250,75 €', '1250.75 €', '1250.75 €'], ['-1 234,5', '-1234.5', '-1234.5'], ['05.03.2024', '05.03.2024', '05.03.2024'], ['1,2,3', '1,2,3', '1,2,3'], ['+49 123 456', '+49 123 456', '+49 123 456'], ['0.250', '0.250', '0.250'], ['10.0.0.9', '10.0.0.9', '10.0.0.9'], ['1,5e-7', '1.5e-7', '1.5e-7']])
    assert.deepEqual([withPoint(text, ',.'), withPoint(text, ','), withPoint(text, '')], [both, comma, text]);
  assert.deepEqual(readColumn(['1,250', '1.250', '$2,50', 'x', ''], { marks: ',.' }), [1.25, 1250, 2.5, null, null]);
  const own = sheet([['1,250', '=A1*2.5'], ['2,500', '=SUM(A1:A2)'], ['1.250', '=A3+0.5']], ',.');
  assert.deepEqual([0, 1, 2].map(r => own.shown(r, 1)), ['3,125', '3,75', '1250,5']);
  assert.deepEqual(typedRows([['1,250', '3,125', 'a, b']], ',.'), [[1.25, 3.125, 'a, b']]);
});
test('every tool that opens a file with semicolons reads the same numbers', async () => {
  const text = 'item;kg;note\nA;1,250;x 1,5\nB;2,500;y\nC;2;z\nD;10,5;z', run = (id, options) => dataTools[id].run({ input: text, delimiter: 'Auto', ...options });
  assert.deepEqual((await run('csv-pivot', { group: 'note', pivot: '', value: 'kg', aggregate: 'Sum' })).table.rows, [['x 1,5', '1,25'], ['y', '2,5'], ['z', '12,5']]);
  assert.deepEqual((await run('csv-analyzer')).table.rows[1], ['kg', 'Number', 0, 4, 1.25, 10.5, 4.0625]);
  assert.match((await run('csv-to-ddl', { tableName: 'data', sampleRows: 1 })).text, /"kg" DOUBLE PRECISION[^]*VALUES \('A', 1\.250, 'x 1,5'\);/);
  assert.deepEqual((await run('csv-chart', { column: 'kg', label: 'item', mode: 'Bar' })).chart.points, [['A', 1.25], ['B', 2.5], ['C', 2], ['D', 10.5]]);
  assert.equal((await run('csv-studio', { sort: 'kg' })).text, 'item;kg;note\nA;1,250;x 1,5\nC;2;z\nB;2,500;y\nD;10,5;z');
  const note = 'kg.csv: The comma in its numbers is the decimal sign: 1,250 is 1.250.', table = await readTable(file('kg.csv', text));
  assert.deepEqual([table.columns.map(({ type, values }) => [type, values[0]]), table.notes], [[['TEXT', 'A'], ['REAL', 1.25], ['TEXT', 'x 1,5']], [note]]);
  const explorer = await engine(), { notes } = await loadFiles(explorer, [file('kg.csv', text)]);
  assert.deepEqual([(await explorer.query('SELECT sum(kg), max(note), count(*) FROM data')).rows.map(row => row.map(Number.isNaN(Number(row[1])) ? String : Number)), notes], [[['16.25', 'z', '4']], [note]]);
  // Between commas and in quotes they stay thousands.
  assert.deepEqual((await readTable(file('a.csv', 'n\n"1,250"'))).notes, ['a.csv: commas were read as thousands separators in n, so 1,250 is 1250.']);
});
test("Excel's first line sep=; names the separator in every tool", async () => {
  const text = 'sep=;\r\nname;qty\r\nA;1\r\nB;2\r\n';
  assert.deepEqual(readSeparated(text).rows, [['name', 'qty'], ['A', '1'], ['B', '2']]);
  const { columns, count } = await readTable(file('sep.csv', text));
  assert.deepEqual([columns.map(({ name }) => name), count], [['name', 'qty'], 2]);
  for (const head of ['', '\ufeff']) {
    const explorer = await engine();
    await loadFiles(explorer, [file('sep.csv', head + text)]);
    const { headers, rows } = await explorer.query('SELECT * FROM data');
    assert.deepEqual([headers, rows.map(row => row.map(String))], [['name', 'qty'], [['A', '1'], ['B', '2']]]);
  }
  assert.equal((await dataTools['csv-to-json'].run({ input: text, delimiter: 'Auto' })).tree?.length ?? JSON.parse((await dataTools['csv-to-json'].run({ input: text, delimiter: 'Auto' })).text).length, 2);
  assert.equal((await dataTools['csv-delimiter-converter'].run({ input: 'sep=|\na|b\n1|2', delimiter: 'Auto', target: 'Comma' })).text, 'a,b\n1,2');
});
test('rows and columns that a formula would lose stay in a clean-up', () => {
  const rows = [['5', '', '=A1+B1'], ['5', '', ''], ['', '', '=SUM(A4:A5)'], ['', '', ''], ['', '', ''], ['7', '', '=A2+D9']];
  assert.deepEqual(keepUsed(rows, [0, 2], { columns: true }), [0, 1, 2]);
  assert.deepEqual(keepUsed(rows, [0, 2, 5]), [0, 1, 2, 4, 5]);
  assert.deepEqual(keepUsed(rows, [0]), [0]);
  // A row that stays can itself need others.
  const chain = Array.from({ length: 20000 }, (_, r) => [r ? `=A${r}` : '1']), start = processorTime();
  assert.equal(keepUsed(chain, [19999]).length, 20000);
  assert.ok(processorTime() - start < 3000);
  // No formula that stays loses its cells, whatever is removed.
  for (let seed = 1; seed < 300; seed++) {
    let state = seed;
    const pick = count => { state = state * 48271 % 2147483647; return state % count; };
    const cells = Array.from({ length: 8 }, () => Array.from({ length: 5 }, () => pick(3) ? '' : pick(2) ? `=SUM(${'ABCDE'[pick(5)]}${pick(8) + 1}:${'ABCDE'[pick(5)]}${pick(8) + 1})` : `=${'ABCDE'[pick(5)]}${pick(8) + 1}+1`));
    for (const columns of [false, true]) {
      const count = columns ? 5 : 8, kept = keepUsed(cells, Array.from({ length: count }, (_, i) => i).filter(() => pick(2)), { columns });
      const removed = Array.from({ length: count }, (_, i) => i).filter(i => !kept.includes(i)), move = removing(removed);
      const left = columns ? cells.flatMap(row => kept.map(c => row[c])) : kept.flatMap(r => cells[r]);
      assert.ok(!left.some(text => moveReferences(text, columns ? { columns: move } : { rows: move }).includes('#REF!')), `seed ${seed}`);
    }
  }
});
test('the table data is always the sheet, and a result keeps only the writing of its own column', async () => {
  const headers = ['Region', 'Discount', 'Price', 'Cost', 'n'], rows = [['N', '100%', '$3', '3', '1,000'], ['S', '5%', '$8', '8', '2,000'], ['E', '50%', '$10', '3', '3,000']];
  const own = sheet(rows), columns = sheetColumns(headers, own.column, own.shown), db = await engine();
  await loadTable(db, columns, 3);
  for (const query of ['CREATE TEMP TABLE data AS SELECT 1 AS a', 'CREATE TEMP VIEW Data AS SELECT 1 AS a', 'DROP TABLE data; CREATE VIEW data AS SELECT 1 AS a', 'BEGIN; DROP TABLE data', 'DROP TABLE data', "ATTACH ':memory:' AS other; USE other", 'CREATE TABLE mine AS SELECT 1 AS a']) {
    await db.query(query);
    await loadTable(db, columns, 3, { again: true });
    assert.equal(Number((await db.query('SELECT count(Region) FROM data')).rows[0][0]), 3, query);
  }
  assert.equal(Number((await db.query('SELECT count(*) FROM mine')).rows[0][0]), 1);
  const result = async query => { const { headers: names, rows: found } = await db.query(query); return resultTexts(names, found, columns, cellText, { others: await otherNumbers(query, names, found, columns, db.query) }); };
  for (const [query, expected] of [
    ["SELECT COUNT(*) AS Discount FROM data WHERE Region = 'N'", [['1']]], ['SELECT COUNT(*) AS Price FROM data', [['3']]], ['SELECT Cost AS Price, Price AS Cost FROM data', [['3', '3'], ['8', '8'], ['3', '10']]],
    ['SELECT * FROM data;', rows], ['SELECT Price, Price * 2 AS twice, n + 1000 AS n FROM data WHERE Price < 9 -- all', [['$3', '6', '2000'], ['$8', '16', '3000']]], ["SELECT Price, repeat('x', n) = '' AS e FROM data LIMIT 1", [['$3', 'false']]],
    ['SELECT Price FROM data UNION ALL SELECT Cost FROM data ORDER BY 1', [['3'], ['3'], ['3'], ['8'], ['8'], ['10']]], ['SELECT min(Price) AS Price, max(Discount) AS Discount FROM data', [['$3', '100%']]],
  ]) assert.deepEqual(await result(query), expected, query);
  assert.equal(Number((await db.query('SELECT count(Region) FROM data')).rows[0][0]), 3);
  const many = Array.from({ length: 70 }, (_, i) => 'c' + i), wide = sheet([many.map((_, i) => `$${i + 1}`)]), prices = sheetColumns(many, wide.column, wide.shown);
  await loadTable(db, prices, 1, { again: true });
  const all = await db.query('SELECT * FROM data');
  assert.equal((await otherNumbers('SELECT * FROM data', all.headers, all.rows, prices, db.query)).size, 0);
});
test('comparing a column of dates or times with text explains what to write', async () => {
  const rows = [['2024-01-05', '09:30', '2024-01-05 09:30', '5']], own = sheet(rows), columns = sheetColumns(['Day', 'Clock', 'Moment', 'n'], own.column, own.shown), db = await engine();
  await loadTable(db, columns, 1);
  const hint = async query => { try { await db.query(query); return 'no error'; } catch (error) { return textHint(duckProblem(error.message), columns); } };
  for (const [name, words, example] of [['Day', 'dates', '2024-03-05'], ['Clock', 'times', '09:30:00'], ['Moment', 'dates with time', '2024-03-05 09:30:00']]) {
    assert.equal(await hint(`SELECT 1 FROM data WHERE ${name} = ''`), `${name} has ${words}. To find empty cells write ${name} IS NULL.`);
    assert.equal(await hint(`SELECT 1 FROM data WHERE ${name} = '1.2.2024'`), `${name} has ${words}. In a query write them as '${example}'. To compare the column with other text write CAST(${name} AS VARCHAR).`);
  }
  assert.equal(await hint("SELECT 1 FROM data WHERE n = ''"), 'n has whole numbers. To find empty cells write n IS NULL.');
});
test('TRUE, columns without a name and damaged lines are the same everywhere', () => {
  assert.equal(recordsText(['f', ''], [['TRUE', '1'], ['False', '2']]).replace(/\s/g, ''), '[{"f":true,"col2":1},{"f":false,"col2":2}]');
  const headers = ['a', 'a', '', ' '], names = columnNames(headers);
  assert.deepEqual([Object.keys(JSON.parse(recordsText(headers, [['1', '2', '3', '4']]))[0]), names], [names, ['a', 'a_2', 'col3', 'col4']]);
  assert.throws(() => jsonRecords('{"a":1}\n{"a":2}\n{bad', { byLine: true }), { message: /^Line 3: Expected property name or '}' \(character 2\)$/ });
  assert.throws(() => jsonRecords('{"a":1}\n{"a":', { byLine: true }), { message: 'Line 2: Unexpected end of JSON input' });
  const own = JSON.parse;
  try {
    // The words of Firefox and Safari.
    for (const [message, expected] of [["JSON.parse: expected property name or '}' at line 1 column 2 of the JSON data", "Line 1: expected property name or '}' (character 2)"], ["JSON Parse error: Expected '}'", "Line 1: Expected '}'"]]) {
      JSON.parse = () => { throw new SyntaxError(message); };
      assert.throws(() => jsonRecords('{bad', { byLine: true }), { message: expected });
    }
  } finally { JSON.parse = own; }
});
test('amounts such as $1.2M and counts such as 1.0B are sorted by value, as in result tables', () => {
  for (const [marks, ...cells] of [['', '$900K', '$1.2M', '$3B'], ['', '12', '900K', '1.0B'], ['', '5 EUR', '12 EUR', '1,200 EUR'], [',.', '€1,250', '€2,5', '€3'], [',', '€1,250', '€2.5', '€3'], [',.', '900 Tsd. €', '1,5 Mio. €'], ['', '9', '10 B', '12 A']]) {
    const start = cells.toReversed(), own = sheet(start.map(text => [text]), marks);
    assert.deepEqual(sortedIndexes(start, { marks, numbers: sortNumbers(own.column(0)) }).map(i => start[i]), cells);
    assert.deepEqual(sortedIndexes(start, { marks }).map(i => start[i]), cells);
  }
});
test('numbers from an Excel file are written as their format shows them, as long as the number stays the same', () => {
  const euro = '_-* #,##0.00\\ "€"_-;-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', dollar = '[$$-409]#,##0.00;[RED]-[$$-409]#,##0.00';
  for (const [value, format, shown] of [[.12, '0%', '12%'], [.1234, '0%', '12.34%'], [.075, '0.00%', '7.50%'], [1200.5, '"$"#,##0.00', '$1,200.50'], [-1200.5, dollar, '-$1,200.50'], [1200.5, euro, '1,200.50 €'], [0, euro, '0.00 €'],
    [-50, '0.00;(0.00)', '(50.00)'], [-50, '#,##0_);(#,##0)', '(50)'], [-50, '#,##0;[Red]#,##0', '-50'], [1.5, '0.00', '1.50'], [1.234, '0.00', '1.234'], [5, '+0;-0;0', '+5'],
    // These have no such form here, or it would be another number.
    [1 / 3, '0.00', 1 / 3], [5, '0" kg"', 5], [501, '00000', 501], [1200, '0.00E+00', 1200], [1200000, '#,##0,', 1200000], [12, '[<100]0.0;0', 12], [.5, '# ?/?', .5], [5, 'General', 5], [5, undefined, 5]]) assert.equal(shownNumber(value, format), shown, format);
});
test('formulas of an Excel file stay when they give the saved result', async () => {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('a');
  sheet.getCell('A3').value = 'n'; // two empty rows above the header
  [2, 3].forEach((n, i) => { sheet.getCell(`A${i + 4}`).value = n; });
  const put = { B3: ['A4', 2], B4: ['A4*2', 4], B5: ['SUM(A3:A5)', 5], C4: ['A2+1', 1], C5: ['A4+Other!A1', 2], D4: ['B4+1', 5], D5: ['A4+A5', 6], E4: ['A5/A4'], E5: ['MAX(A:A)'], F4: ['F5', 0], F5: ['F4', 0], G4: ['A4/0', { error: '#DIV/0!' }] };
  for (const [place, [formula, result]] of Object.entries(put)) sheet.getCell(place).value = { formula, result };
  const { sheets: [{ rows, formulas }] } = await readWorkbook(new Uint8Array(await workbook.xlsx.writeBuffer()), { written: true });
  const taken = takeFormulas(rows.slice(3).map(row => row.map(String)), formulas, 3);
  assert.deepEqual(taken, { rows: [['2', '=A1*2', '1', '=B1+1', '=A2/A1', '0', '=A1/0'], ['3', '=SUM(A1:A2)', '2', '6', '', '0', '']], fixed: 6, empty: 1 });
  assert.equal((await readWorkbook(new Uint8Array(await workbook.xlsx.writeBuffer()))).sheets[0].rows[3][1], 4); // the other tools get results
});
test('a long line is drawn in pieces, with the same highest and lowest points', () => {
  const calls = [], ctx = Object.fromEntries(['beginPath', 'moveTo', 'lineTo', 'stroke'].map(name => [name, (...at) => calls.push([name, ...at])]));
  strokeLine(ctx, 3, i => [i * 20, i]);
  assert.deepEqual(calls, [['beginPath'], ['moveTo', 0, 0], ['lineTo', 20, 1], ['lineTo', 40, 2], ['stroke']]);
  calls.length = 0;
  strokeLine(ctx, 5, i => i === 2 ? null : [i * 20, i]);
  assert.deepEqual(calls.map(([name]) => name), ['beginPath', 'moveTo', 'lineTo', 'moveTo', 'lineTo', 'stroke']);
  calls.length = 0;
  const heights = Array.from({ length: 200000 }, (_, i) => i * 7919 % 1000);
  strokeLine(ctx, heights.length, i => [i / 400, heights[i]]);
  let longest = 0, length = 0;
  for (const [name] of calls) { length = name === 'beginPath' ? 0 : length + 1; longest = Math.max(longest, length); }
  assert.ok(calls.length < 2500 && longest <= 205, `${calls.length} calls, ${longest} in one path`);
  const drawn = calls.filter(([, x]) => Math.floor(x) === 300).map(([, , y]) => y), own = heights.slice(120000, 120400);
  assert.deepEqual([Math.min(...drawn), Math.max(...drawn), drawn[0], drawn.at(-1)], [Math.min(...own), Math.max(...own), own[0], own.at(-1)]);
});
test('Brotli data is read as Node reads it', async () => {
  const read = await brotliReader();
  for (const data of [Buffer.from('a'), Buffer.from('name;1,25\n'.repeat(20000)), Buffer.from(Array.from({ length: 70000 }, (_, i) => i * i % 251)), Buffer.alloc(0)]) for (const quality of [1, 11]) {
    const packed = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });
    assert.ok(data.equals(read(packed, data.length)), `${data.length} bytes`);
  }
  assert.throws(() => read(brotliCompressSync(Buffer.from(Array.from({ length: 1000 }, (_, i) => i * i % 251))).subarray(0, 100), 1000), /damaged/);
});
