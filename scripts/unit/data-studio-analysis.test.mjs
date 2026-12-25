// The parts of Data Studio's SQL, sorting and charts that work without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { axisSteps, pieSlices } from '../../src/shared/charts.js';
import { arrowColumns, cellText, duckProblem, loadTable, stayLocal } from '../../src/shared/duck-tables.js';
import { createCalculator, sortNumbers } from '../../src/shared/formulas.js';
import { nameInQuery, previewText, resultTexts, sheetColumns } from '../../src/shared/sheet-sql.js';
import { writeWorkbook } from '../../src/shared/sheets.js';
import { sortedIndexes } from '../../src/shared/tables.js';

// DuckDB as in the browser, but in this process.
globalThis.XMLHttpRequest = class { open(method, url) { throw new Error('A request to ' + url); } };
const duckFile = name => fileURLToPath(new URL('../../node_modules/@duckdb/duckdb-wasm/dist/' + name, import.meta.url));
const duck = createRequire(import.meta.url)(duckFile('duckdb-node-blocking.cjs'));
let engine;
/** Runs queries on a sheet, each on a new copy, and returns the texts for the cells or the message. */
async function sql(headers, rows, ...queries) {
  engine ??= duck.createDuckDB({ mvp: { mainModule: duckFile('duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: duckFile('duckdb-eh.wasm'), mainWorker: '' } }, new duck.VoidLogger(), duck.NODE_RUNTIME).then(async made => { await made.instantiate(() => {}); return made; });
  const db = await engine, own = createCalculator(rows, headers.length), columns = sheetColumns(headers, own.column, own.shown), results = [];
  for (const text of queries) {
    db.reset();
    db.open({});
    const connection = db.connect();
    const query = async sql => {
      const table = connection.query(sql), values = arrowColumns(table);
      return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => values.map(column => column[i])) };
    };
    await stayLocal(query);
    await loadTable({ query, register: async (name, bytes) => db.registerFileBuffer(name, bytes), drop: async name => db.dropFile(name) }, columns, rows.length);
    try { const result = await query(text); results.push(resultTexts(result.headers, result.rows, columns, cellText)); } catch (error) { results.push(duckProblem(error.message)); }
  }
  return { results, columns, types: columns.map(({ type }) => type.sql) };
}
const table = text => { const [headers, ...rows] = text.trim().split('\n').map(line => line.split(',')); return [headers, rows]; };
const sales = table('Month,Product,Units,Revenue\nJan,Widget,120,2400\nFeb,Widget,135,2700\nMar,Gadget,98,2940\nApr,Gadget,110,3300\nMay,Widget,142,2840\nJun,Gadget,121,3630\nJul,Widget,158,3160\nAug,Gadget,104,3120');

test('LK-070 numbers are numbers in SQL', async () => {
  const { types, results } = await sql(...sales, 'SELECT MIN(Units), MAX(Units), SUM(Units), COUNT(*) FILTER (Units > 99) FROM data', 'SELECT Month, Units FROM data ORDER BY Units DESC LIMIT 3',
    `SELECT COUNT(*) FROM data WHERE Units > '99'`, 'SELECT SUM(CAST("Units" AS DOUBLE)) AS total FROM data', 'SELECT Product, AVG(Units), MEDIAN(Revenue), STDDEV(Units) FROM data GROUP BY 1 ORDER BY 1');
  assert.deepEqual(types, ['VARCHAR', 'VARCHAR', 'BIGINT', 'BIGINT']);
  // The averages, medians and deviations are those of Python's sqlite3 and statistics.
  assert.deepEqual(results, [[['98', '158', '988', '7']], [['Jul', '158'], ['May', '142'], ['Feb', '135']], [['7']], [['988']], [['Gadget', '108.25', '3210', '9.81070843517429'], ['Widget', '138.75', '2770', '15.7770930993852']]]);
});
test('LK-070 the type of a column comes from all its cells, and blanks are null', async () => {
  const rows = [
    ['007', '1234567890123456789', '1', '1.50', '2024-03-05', '2024-03-05 09:30', '08:30', '25:15', 'TRUE', '$1,200', '12%', 'n/a', '', '=C1/3', '1850-05-01'],
    ['12', '5', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['3', '6', '2', '2', '2023-01-31', '2023-01-31', '23:59:30', '01:00', 'false', '$50', '50%', '3', ' ', '=C2/0', '2020-01-01'],
  ];
  const { types, columns, results: [all, counts, calc, order] } = await sql([...'abcdefghijklmno'], rows, 'SELECT * FROM data', 'SELECT COUNT(c), COUNT(d), COUNT(e), COUNT(l), COUNT(m), COUNT(n) FROM data',
    `SELECT MAX(b), SUM(d), MAX(e), date_diff('day', MIN(e), MAX(e)), MAX(f), MAX(g), MAX(h), SUM(epoch(h)) / 3600, SUM(epoch(g)), bool_or(i), SUM(j), SUM(k), year(MIN(o)) FROM data`, 'SELECT a FROM data ORDER BY a');
  assert.deepEqual(types, ['VARCHAR', 'VARCHAR', 'BIGINT', 'DOUBLE', 'DATE', 'TIMESTAMP', 'TIME', 'INTERVAL', 'BOOLEAN', 'BIGINT', 'DOUBLE', 'VARCHAR', 'VARCHAR', 'DOUBLE', 'DATE']);
  // What a query only passes on stays as it is written in the sheet.
  assert.deepEqual(all, rows.map((row, r) => row.map((text, c) => c === 12 ? '' : c === 13 ? ['0.333333333333333', '', ''][r] : text)));
  assert.deepEqual(counts, [['2', '2', '2', '2', '0', '1']]);
  assert.deepEqual(calc, [['6', '3.5', '2024-03-05', '399', '2024-03-05 09:30:00', '23:59:30', '25:15:00', '26.25', '116970', 'true', '1250', '0.62', '1850']]);
  assert.deepEqual(order, [['007'], ['12'], ['3']]);
  assert.deepEqual(columns.map(({ odd }) => odd), ['007', '1234567890123456789', ...Array(9).fill(null), 'n/a', null, null, null]);
  assert.equal(columns[13].errors, 1);
});
test('LK-071 decimals, dates, times, long numbers and null come back exactly', async () => {
  const { results } = await sql(['item', 'price'], [['pen', '19.99'], ['ink', '5.25']], 'SELECT item, CAST(price AS DECIMAL(10,2)) AS price FROM data', 'SELECT CAST(price * 10 AS DECIMAL(10,1)) AS price FROM data',
    `SELECT 1.5, 0.5 * 3, 0.1 + 0.2, 0.1::DOUBLE + 0.2::DOUBLE, DATE '2024-03-15', TIMESTAMP '2026-03-15 10:20:30', TIME '10:00:00', INTERVAL 1 DAY, NULL, 0.1::FLOAT, 1 / 3`,
    'SELECT 9007199254740993, 170141183460469231731687303715884105727::HUGEINT, SUM(9007199254740993), 1e20::DOUBLE, [1, 2], -0.05::DECIMAL(4,2) FROM data', 'SELECT * FROM data WHERE price < 6', 'SELECT price + 0.01 AS price FROM data');
  assert.deepEqual(results, [[['pen', '19.99'], ['ink', '5.25']], [['199.9'], ['52.5']],
    [['1.5', '1.5', '0.3', '0.3', '2024-03-15', '2026-03-15 10:20:30', '10:00:00', '1 day', '', '0.1', '0.333333333333333']],
    [['9007199254740993', '170141183460469231731687303715884105727', '18014398509481986', '100000000000000000000', '[1,2]', '-0.05']], [['ink', '5.25']], [['20'], ['5.26']]]);
  assert.equal(previewText(['a', 'b'], [[null, ''], [1, 'x']], [['', ''], ['1', 'x']], 1), 'a | b\nNULL | \n… and 1 more row');
});
test('LK-370 rows, separators and quotes of the sheet reach DuckDB as they are', async () => {
  const same = async (headers, rows) => assert.deepEqual((await sql(headers, rows, 'SELECT * FROM data')).results[0], rows);
  await same(['ticket', 'owner'], [['#101', 'Ann'], ['#102', 'Bob'], ['103', 'Cy']]);
  await same(['key'], [['#1'], ['2'], ['3'], ['']]);
  await same(['skills'], [['html;css'], ['js;ts'], ['sql;python']]);
  await same(['a'], [['x|y'], ['"quoted"'], ['one\ntwo\r\nthree'], ["it's"], ['\\'], ['null'], ['a\tb'], ['"']]);
  await same(['n', 't'], [...Array.from({ length: 25000 }, (_, i) => [String(i), 'r' + i]), ['7', 'late "quote", and comma']]);
  const { results, columns } = await sql(['', 'a b', 'A B', 'select'], [['1', '2', '3', '4']], 'SELECT col1, "a b", "A B_2", "select" FROM data');
  assert.deepEqual([results[0], columns.map(({ name }) => nameInQuery(name))], [[['1', '2', '3', '4']], ['col1', '"a b"', '"A B_2"', '"select"']]);
});
test('SQL over a sheet asks for no other files and explains what is missing', async () => {
  const { results } = await sql(['a'], [['1']], "SELECT * FROM read_csv('https://example.com/a.csv')", 'SELECT nothing FROM data', 'SELECT current_date = today()');
  assert.match(results[0], /Permission Error|disabled/);
  assert.match(results[1], /nothing/);
  assert.deepEqual(results[2], [['true']]);
});

const sorted = (texts, direction) => { const own = createCalculator(texts.map(text => [text]), 1); return sortedIndexes(texts.map((_, r) => own.shown(r, 0)), { descending: direction < 0, numbers: sortNumbers(own.column(0)) }).map(i => texts[i]); };
test('LK-367 mixed columns have one order, whatever order they start in', () => {
  const houses = ['9', '10B', '10', '2', '100'];
  // LibreOffice 26.8 gives the same ascending orders, except that it puts a10 before a2.
  for (let i = 0; i < 5; i++) assert.deepEqual(sorted([...houses.slice(i), ...houses.slice(0, i)], 1), ['2', '9', '10', '100', '10B']);
  assert.deepEqual(sorted(['b', '10', '', '2', 'a10', 'a2', '=1/0', '-3', ' '], 1), ['-3', '2', '10', 'a2', 'a10', 'b', '=1/0', '', ' ']);
  // Backwards too, numbers stay before text and blanks at the end.
  assert.deepEqual(sorted(['b', '10', '', '2', 'a10', 'a2', '=1/0', '-3'], -1), ['10', '2', '-3', 'b', 'a10', 'a2', '=1/0', '']);
  assert.deepEqual(sorted(['1920-01-01', 'x', '1850-05-01', '2020-02-02', '2020-02-02T10:00:00'], 1), ['1850-05-01', '1920-01-01', '2020-02-02', '2020-02-02T10:00:00', 'x']);
  assert.deepEqual(sorted(['1234567890123456789', '1234567890123456780', '-1234567890123456789', '-1234567890123456780'], 1), ['-1234567890123456789', '-1234567890123456780', '1234567890123456780', '1234567890123456789']);
  assert.deepEqual(sorted(['5', '5.0', '$5', '1'], -1), ['5', '5.0', '$5', '1']);
});

test('LK-784 the steps of an axis enclose the values and fit their size', () => {
  const labels = (...ends) => axisSteps(...ends).map(({ label }) => label).join(' ');
  for (const [low, high, expected] of [
    [0, .08, '0.00 0.02 0.04 0.06 0.08'], [-30, 50, '-40 -20 0 20 40 60'], [0, 158, '0 50 100 150 200'], [0, 3630, '0 1,000 2,000 3,000 4,000'], [0, 123456, '0 50K 100K 150K'],
    [1000100, 1000250, '1,000,100 1,000,150 1,000,200 1,000,250'], [0, 3e-9, '0 5e-10 1e-9 1.5e-9 2e-9 2.5e-9 3e-9'], [0, 0, '0.0 0.2 0.4 0.6 0.8 1.0'], [-5, -5, '-5 -4 -3 -2 -1 0'],
  ]) assert.equal(labels(low, high), expected);
  for (let i = 0; i < 3000; i++) {
    const [low, high] = [Math.random() - .5, Math.random() - .5].map(value => value * 10 ** Math.floor(Math.random() * 30 - 15)).sort((a, b) => a - b), steps = axisSteps(low, high);
    assert.ok(steps[0].value <= low + 1e-6 * (high - low) && steps.at(-1).value >= high - 1e-6 * (high - low) && steps.length > 2 && steps.length < 9, `${low} to ${high}: ${steps.map(({ value }) => value)}`);
  }
});
test('LK-369 slices have names, shares that add up and colours of their own', () => {
  const slices = pieSlices([...'abcdefghijkl'], Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(new Set(slices.map(({ color }) => color)).size, 12);
  assert.ok(Math.abs(slices.reduce((sum, { share }) => sum + share, 0) - 1) < 1e-12);
  const many = pieSlices(Array.from({ length: 30 }, (_, i) => 'n' + i), Array.from({ length: 30 }, (_, i) => i === 3 ? null : i));
  assert.deepEqual([many.length, many[0].label, many.at(-1).label, many.at(-1).value], [12, 'n19', 'Other (18 values)', 168]);
});

test('TRUE and FALSE in capitals count like true and false, and each minus sign calculates', async () => {
  const own = createCalculator([['TRUE', '=A1+1'], ['False', '=A2+1'], ['x y', '=--A3'], ['2024-03-05', '=--A4'], ['5', '=--A5'], ['5', '=---A6'], ['true', '=--A7']], 2);
  // As in LibreOffice.
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(r => own.shown(r, 1)), ['2', '1', '#VALUE!', '45356', '5', '-5', '1']);
  const { default: ExcelJS } = await import('exceljs'), workbook = new ExcelJS.Workbook(), bytes = await writeWorkbook([{ name: 'a', headers: ['ok'], rows: [['TRUE'], ['False'], ['Truex']] }]);
  await workbook.xlsx.load(bytes);
  assert.deepEqual([2, 3, 4].map(r => workbook.worksheets[0].getCell(r, 1).value), [true, false, 'Truex']);
});
