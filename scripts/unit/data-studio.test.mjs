// The tables of Data Studio: names in queries, sheets with a cell far to the right, and formulas in rows that end early.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { writeDelimited } from '../../src/shared/delimited.js';
import { arrowColumns, cellText, loadFiles, statementsOf, stayLocal, valueText } from '../../src/shared/duck-tables.js';
import { readMoment } from '../../src/shared/dates.js';
import { createCalculator, keepUsed, takeFormulas } from '../../src/shared/formulas.js';
import { nameInQuery, sheetColumns, textHint } from '../../src/shared/sheet-sql.js';
import { columnsWithText, readWorkbook, typedRows, writeWorkbook } from '../../src/shared/sheets.js';
import { sortedIndexes } from '../../src/shared/tables.js';
import { processorTime } from './processor-time.mjs';

let made;
/** DuckDB as in the browser, but in this process, with nothing in it. */
async function duckDB() {
  const file = name => fileURLToPath(new URL('../../node_modules/@duckdb/duckdb-wasm/dist/' + name, import.meta.url));
  globalThis.XMLHttpRequest = class { open(method, url) { throw new Error('A request to ' + url); } };
  const duck = createRequire(import.meta.url)(file('duckdb-node-blocking.cjs'));
  made ??= duck.createDuckDB({ mvp: { mainModule: file('duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: file('duckdb-eh.wasm'), mainWorker: '' } }, new duck.VoidLogger(), duck.NODE_RUNTIME).then(async db => { await db.instantiate(() => {}); return db; });
  const db = await made;
  db.reset();
  db.open({});
  return db;
}

test('A column name is written in quotes exactly where DuckDB needs them', async () => {
  const db = await duckDB();
  const connection = db.connect(), all = query => connection.query(query).toArray().map(row => Object.values(row.toJSON()));
  const words = all('SELECT DISTINCT keyword_name, keyword_category FROM duckdb_keywords()');
  assert.ok(words.length > 400);
  for (const word of [...new Set([...words.map(([word]) => word), 'current_date', 'user', 'data', 'count', 'rowid', 'Group', 'Units'])]) {
    const name = nameInQuery(word);
    connection.query(`CREATE OR REPLACE TABLE data (id INTEGER, "${word}" INTEGER)`);
    connection.query('INSERT INTO data VALUES (7, 42)');
    const found = all(`SELECT ${name}, CAST(${name} AS VARCHAR), 'n' || ${name} FROM data WHERE ${name} = 42 AND NOT ${name} IS NULL GROUP BY id, ${name} ORDER BY ${name} DESC`);
    assert.deepEqual(found, [[42, '42', 'n42']], word);
  }
  for (const [, category] of words.filter(([word]) => nameInQuery(word) === word)) assert.notEqual(category, 'reserved');
  assert.deepEqual(['group', 'Order', 'select', 'left', 'date', 'year', 'name', 'a b', 'ü'].map(nameInQuery), ['"group"', '"Order"', '"select"', '"left"', 'date', 'year', 'name', '"a b"', '"ü"']);
});
test('The hint for a text function writes such a name in quotes', () => {
  const message = `Binder Error: No function matches the given name and argument types 'upper(BIGINT)'. You might need to add explicit type casts.\n\tCandidate functions:\n\tupper(VARCHAR) -> VARCHAR\n\nLINE 1: SELECT upper("group") FROM data\n               ^`;
  assert.equal(textHint(message, [{ name: 'group', type: { sql: 'BIGINT' }, words: 'whole numbers' }]), '"group" has whole numbers. For text functions write CAST("group" AS VARCHAR).');
});
test('Rows that end before the last column give the same files and the same SQL table as rows with all cells', async () => {
  const headers = ['n', '', 'b', 'far'], short = [['1,250', '', 'x'], [], ['=A1*2'], ['', '', '', '7,5'], ['']], full = short.map(row => headers.map((_, c) => row[c] ?? ''));
  for (const separator of [',', '\t']) assert.equal(writeDelimited([headers, ...short], separator, 4), writeDelimited([headers, ...full], separator));
  assert.equal(writeDelimited([['n'], [], ['']], ',', 1), 'n\n""\n""');
  const columns = (rows, filled) => { const own = createCalculator(rows, 4); return sheetColumns(headers, own.column, own.shown, filled); };
  assert.deepEqual(columns(short, new Set([0, 2, 3])), columns(full));
  const [first, second] = await Promise.all([short, full].map(async rows => readWorkbook(await writeWorkbook([{ name: 'S', headers, rows }]))));
  assert.deepEqual(first, second);
  assert.deepEqual((await readWorkbook(await writeWorkbook([{ name: 'S', headers, rows: short }]), { short: true })).sheets[0].rows.map(row => row.length), [4, 3, 0, 1, 4]);
});
test('An empty column that a formula uses stays in a clean-up, also when every row ends before it', () => {
  assert.deepEqual(keepUsed([['5', '=A1+C1'], ['6']], [0, 1], { columns: 4 }), [0, 1, 2]);
  assert.deepEqual(keepUsed([['5', '=SUM(C1:D2)'], ['6']], [0, 1], { columns: 4 }), [0, 1, 3]);
  assert.deepEqual(keepUsed([['5', '=A1+Z1'], ['6']], [0, 1], { columns: 4 }), [0, 1]);
});
test('Formulas, dates and formatted numbers of an Excel file are the same with rows that end at their last cell', async () => {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('S');
  sheet.addRow(['Item', 'Price', 'Share', 'Sum', 'Odd', 'Missing']);
  for (let r = 2; r < 7; r++) {
    sheet.addRow([`i${r}`, 1000 * r, r / 100, { formula: `B${r}*2`, result: 2000 * r }]);
    Object.assign(sheet.getCell(`B${r}`), { numFmt: '#,##0.00' });
    sheet.getCell(`C${r}`).numFmt = '0%';
  }
  sheet.getCell('E3').value = { formula: 'ROUND(B3,0)', result: 3000 };
  sheet.getCell('F4').value = { formula: 'ROUND(B4,0)' };
  sheet.getCell('F5').value = { formula: 'B5+1' };
  const bytes = await workbook.xlsx.writeBuffer();
  const load = async options => {
    const { sheets: [{ rows, formulas }] } = await readWorkbook(bytes, { written: true, ...options });
    const taken = takeFormulas(rows.slice(1).map(row => row.map(String)), formulas, 1);
    return { lengths: rows.map(row => row.length), ...taken, rows: taken.rows.map(row => Array.from({ length: 6 }, (_, c) => row[c] ?? '')) };
  };
  const [full, short] = await Promise.all([load({}), load({ short: true })]);
  assert.deepEqual(full.lengths, [6, 6, 6, 6, 6, 6]);
  assert.deepEqual(short.lengths, [6, 4, 5, 6, 6, 4]);
  assert.deepEqual({ ...short, lengths: 0 }, { ...full, lengths: 0 });
  assert.deepEqual([short.rows[1], short.rows[3], short.fixed, short.empty], [['i3', '3,000.00', '3%', '=B2*2', '3000', ''], ['i5', '5,000.00', '5%', '=B4*2', '', '=B4+1'], 1, 1]);
});
test('The formulas of a sheet with a cell in column XFD are taken without rows of that width', () => {
  const count = 5000, rows = Array.from({ length: count }, (_, r) => [String(r), String(2 * r)]), formulas = rows.map((_, r) => ({ r: r + 1, c: 1, text: `=A${r + 2}*2`, computed: true }));
  rows[7] = Array.from({ length: 16384 }, (_, c) => c < 2 ? rows[7][c] : c === 16383 ? 'far' : '');
  const start = processorTime(), taken = takeFormulas(rows, formulas, 1), spent = processorTime() - start;
  assert.deepEqual([taken.fixed, taken.empty, taken.rows.length, taken.rows[7].length, taken.rows[7].at(-1)], [0, 0, count, 16384, 'far']);
  assert.ok(taken.rows.every((row, r) => row[1] === `=A${r + 1}*2`));
  assert.ok(spent < 1500, `${Math.round(spent)} ms`);
});
test('A formula of an Excel file stays when it refers to cells beyond the last column or to its own row of a range', () => {
  const formulas = [[0, 2, '=A2+H2'], [0, 3, '=SUM(C2:XFD2)-C2-D2+4'], [1, 1, '=A2:A4*2'], [1, 2, '=G3']].map(([r, c, text]) => ({ r: r + 1, c, text, computed: true }));
  const taken = takeFormulas([['2', '5', '2', '0'], ['3', '6', '0'], ['4']], formulas, 1);
  // The second one depends on its own result.
  assert.deepEqual(taken, { rows: [['2', '5', '=A1+H1', '0'], ['3', '=A1:A3*2', '=G2'], ['4']], fixed: 1, empty: 0 });
});
test('A cell that is typed into a blank column counts in every formula, and the other blank columns stay blank', () => {
  let rows = [['1', '', '', '=SUM(A1:C1)', '=C1+1'], ['2']];
  const own = createCalculator(rows, 5);
  assert.deepEqual([own.value(0, 3), own.value(0, 4), own.column(1), own.column(2)], [1, 1, [null, null], [null, null]]);
  const type = (r, c, text) => { rows = rows.with(r, Array.from({ length: Math.max(rows[r].length, c + 1) }, (_, i) => i === c ? text : rows[r][i] ?? '')); own.edited(rows, r, c); };
  type(0, 2, '5');
  assert.deepEqual([own.value(0, 3), own.value(0, 4), own.column(1), own.column(2)], [6, 6, [null, null], [5, null]]);
  type(1, 1, '=A2*10');
  type(0, 1, '7');
  assert.deepEqual([own.value(0, 3), own.column(1), own.column(2)], [13, [7, 20], [5, null]]);
  type(0, 2, '');
  assert.deepEqual([own.value(0, 3), own.value(0, 4), own.column(2)], [8, 1, [null, null]]);
});
test('Sums over all columns are quick in a sheet with a cell in column XFD', () => {
  const rows = Array.from({ length: 5000 }, (_, r) => ['1', '2', `=SUM(D${r + 1}:XFD${r + 1})`]);
  rows[9] = Array.from({ length: 16384 }, (_, c) => rows[9][c] ?? (c === 16383 ? '4' : ''));
  const start = processorTime(), own = createCalculator(rows, 16384), values = own.column(2), spent = processorTime() - start;
  assert.deepEqual([values[9], values.filter(Boolean).length, values.length], [4, 1, 5000]);
  assert.ok(spent < 6000, `${Math.round(spent)} ms`);
});

test('DuckDB keeps the order of the keys in objects, and a key that a JSON file has twice is named', async () => {
  const db = await duckDB(), connection = db.connect();
  const query = async sql => {
    const table = connection.query(sql), values = arrowColumns(table);
    return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => values.map(column => column[i])) };
  };
  await stayLocal(query);
  const engine = { query, register: async (name, bytes) => db.registerFileBuffer(name, bytes), drop: async name => db.dropFile(name) };
  const shown = async sql => (await query(sql)).rows.map(row => row.map(cellText));
  const written = '{"b":1,"2024":2,"2023":3}';
  assert.deepEqual(await shown(`SELECT {'b': 1, '2024': 2, '2023': 3}, MAP {'b': 1, '2024': 2, '2023': 3}, [{'b': 1, '2024': 2, '2023': 3}], MAP {2024: 'x', 2023: 'y'}`), [[written, written, `[${written}]`, '{"2024":"x","2023":"y"}']]);
  assert.equal(valueText(new Map([['b', 1], ['2024', 2], ['2023', 3]]), { sql: 'VARCHAR' }), written);
  // From a file: a repeated key in the first object, one inside of an object, and a file without any.
  const { notes } = await loadFiles(engine, [new File([`[{"a":1,"a":2,"in":${written}},{"a":3,"in":null}]`], 'r.json'), new File(['{"u":{"id":1,"id":2}}\n{"u":{"id":3}}\n'], 'lines.jsonl'), new File(['[{"a":1}]'], 'plain.json')]);
  assert.deepEqual(notes, ['r.json: This key appears more than once in the same object: [].a. Only the last value was kept.', 'lines.jsonl: This key appears more than once in the same object: u.id. Only the last value was kept.']);
  assert.deepEqual([await shown('SELECT * FROM r'), await shown('SELECT u.id FROM lines')], [[['2', written], ['3', '']], [['2'], ['3']]]);
  connection.close();
});
test('The columns with text are those whose empty cells are no null in JSON', () => {
  for (const marks of ['', ',.']) {
    const rows = [['1', '', 'x', 'true', '', '007', '1,5', ' '], ['', '', '', '', '2'], ['2,5', '', '5', '', 'n/a', '', '', '']], full = rows.map(row => Array.from({ length: 8 }, (_, c) => row[c] ?? ''));
    const text = columnsWithText(rows, marks), empty = typedRows([...full, Array(8).fill('')], marks).at(-1);
    assert.deepEqual(empty, Array.from({ length: 8 }, (_, c) => text[c] ? '' : null), marks);
    assert.deepEqual([text[0], text[1], text[5]], [!marks, false, true]);
  }
});

test('A formula whose saved result is the empty text is a fixed value, and one without a result is empty', async () => {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('S');
  sheet.addRow(['a', 'b', 'c']);
  for (let r = 2; r < 5; r++) sheet.addRow([r === 3 ? 3 : null, { formula: `IF(A${r}="","",A${r}*2)`, result: r === 3 ? 6 : '' }, r === 4 ? { formula: 'ROUND(A3,0)' } : 'x']);
  sheet.getCell('B9').value = { formula: 'IF(A9="","",1)', result: '' }; // below everything that is shown
  const { sheets: [{ rows, formulas }], uncomputed } = await readWorkbook(await workbook.xlsx.writeBuffer(), { written: true, short: true });
  assert.deepEqual([uncomputed, formulas.map(({ computed }) => computed)], [1, [true, true, true, false, true]]);
  const { fixed, empty, rows: taken } = takeFormulas(rows.slice(1).map(row => row.map(String)), formulas, 1);
  assert.deepEqual([fixed, empty, taken], [4, 1, [['', '', 'x'], ['3', '6', 'x'], ['', '', '']]]);
  // Nothing of the way through exceljs is left in the cells.
  assert.deepEqual((await readWorkbook(await workbook.xlsx.writeBuffer())).sheets[0].rows, [['a', 'b', 'c'], ['', '', 'x'], [3, 6, 'x']]);
});
test('Dates with the names of months and days in other languages are dates, and other texts are none', () => {
  const dates = {
    '2024-06-05': ['5 Juni 2024', '5. Juni 2024', 'Mi, 5. Juni 2024', 'Juni 5, 2024', '5 juin 2024', '5 de junio de 2024', 'mercoledì 5 giugno 2024', '5 czerwca 2024'],
    '2024-03-01': ['1. März 2024', '1 Mrz. 2024', '1er mars 2024', '1º de março de 2024', '1-mrt-2024', '1 Ma\u0308rz 2024'],
    '2022-02-07': ['Weds, 7 Feb 2022', 'Wednesday 7 Feb 2022', 'Mo., 7 Feb 2022'],
    '2024-10-03 14:30:00': ['3 Oktober 2024 14:30', 'Donnerstag, 3. Okt. 2024, 14:30'],
  };
  // A name that Excel does not know, and one of a day that may be wrong, stays a text in an Excel file.
  for (const [iso, texts] of Object.entries(dates)) for (const text of texts) { const { iso: found, format } = readMoment(text); assert.deepEqual([found, format], [iso, null], text); }
  assert.deepEqual(['5 Mar 2024', '5-Mar-2024', 'March 5, 2024', 'Apr 5 2024'].map(text => readMoment(text).format), ['[$-409]d mmm yyyy', '[$-409]d-mmm-yyyy', '[$-409]mmmm d, yyyy', '[$-409]mmm d yyyy']);
  for (const text of ['31 Juni 2024', '5 Items 2024', 'Set 5 2024', 'Room 5 Mar 2024', '5 Junior 2024', 'iPhone 12 2024']) assert.equal(readMoment(text), null, text);
  const sorted = list => sortedIndexes(list, { dayFirst: true }).map(i => list[i]);
  assert.deepEqual(sorted(['1 April 2024', '3 Juli 2023', '5 Juni 2024', '2 Januar 2024']), ['3 Juli 2023', '2 Januar 2024', '1 April 2024', '5 Juni 2024']);
  assert.deepEqual(sorted(['Monday, 5 Feb 2024', 'Tue 6 Feb 2023', 'Weds, 7 Feb 2022']), ['Weds, 7 Feb 2022', 'Tue 6 Feb 2023', 'Monday, 5 Feb 2024']);
});
test('Formulas of an Excel file keep their number format, on screen and in the next Excel file', async () => {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('S'), formats = ['0.00', '$#,##0.00', '0%', '0.0" kg"', 'yyyy-mm-dd', 'General', '#,##0;(#,##0)'];
  sheet.addRow(['n', ...formats]);
  const results = r => [1.5 * r, 1785 * r, .19 * r, 3 * r, 45000 + r, 2 * r, -4000 * r];
  for (let r = 1; r < 4; r++) {
    sheet.addRow([r, ...results(r).map((result, i) => ({ formula: ['A#*1.5', 'A#*1785', 'A#*0.19', 'A#*3', 'A#+45000', 'A#*2', '-A#*4000'][i].replace('#', r + 1), result }))]);
    formats.forEach((format, i) => { sheet.getCell(r + 1, i + 2).numFmt = format; });
  }
  const { sheets: [{ rows, formulas }] } = await readWorkbook(await workbook.xlsx.writeBuffer(), { written: true, short: true });
  const taken = takeFormulas(rows.slice(1).map(row => row.map(String)), formulas, 1), own = createCalculator(taken.rows, 8, '', taken.formats);
  const line = r => Array.from({ length: 8 }, (_, c) => own.shown(r, c));
  // A calculated number is no date here, so that one is a fixed value.
  assert.deepEqual([taken.fixed, line(0), line(2)], [3, ['1', '1.50', '$1,785.00', '19%', '3', '2023-03-16', '2', '(4,000)'], ['3', '4.50', '$5,355.00', '57%', '9', '2023-03-18', '6', '(12,000)']]);
  assert.deepEqual([own.exact(2, 2), own.value(2, 2)], ['5355', 5355]);
  assert.ok(taken.formats[0] === taken.formats[2]);
  // Digits that the format hides are shown, as in cells that hold a number.
  const edited = taken.rows.with(0, taken.rows[0].with(0, '1.003'));
  own.edited(edited, 0, 0, taken.formats);
  assert.deepEqual([own.shown(0, 1), own.shown(0, 3), own.shown(1, 1)], ['1.5045', '19.057%', '3.00']);
  // The same without formats, and with a result that is no number.
  assert.equal(createCalculator(taken.rows, 8).shown(2, 2), '5355');
  assert.equal(createCalculator([['x', '=A1*2', '=1/0']], 3, '', [{ 1: '0.00', 2: '0.00' }]).shown(0, 1), '#VALUE!');
  const again = new ExcelJS.Workbook();
  await again.xlsx.load(await writeWorkbook([{ name: 'S', headers: ['a', 'b', 'c'], rows: [['1', { formula: 'A2*1.005', result: 1.005, format: '$#,##0.00' }, { formula: null, result: 2.5, format: '0.0" kg"' }]] }]));
  assert.deepEqual(['B2', 'C2'].map(name => [again.worksheets[0].getCell(name).value, again.worksheets[0].getCell(name).numFmt]), [[{ formula: 'A2*1.005', result: 1.005 }, '$#,##0.00'], [2.5, '0.0" kg"']]);
});
test('A mistake in one of several statements is named with its line in the whole query', async () => {
  const connection = (await duckDB()).connect();
  const failed = sql => {
    try { for (const { sql: statement, lines } of statementsOf(sql)) connection.query(lines + statement); return ''; } catch (error) { return /LINE \d+: .*/.exec(error.message)?.[0]; }
  };
  assert.equal(failed('CREATE TABLE t AS\nSELECT 1 AS a;\nSELECT a\nFROM t\nWHER a > 1;'), 'LINE 5: WHER a > 1');
  assert.equal(failed("SELECT ';\n;' AS a; -- one;\n/* two;\n*/ SELECT b\r\nFRM t"), 'LINE 5: FRM t');
  assert.equal(failed('SELECT 1;\n\n;SELECT nothing'), 'LINE 3: SELECT nothing');
  assert.deepEqual(statementsOf('SELECT 1;\n SELECT 2; ;'), [{ sql: 'SELECT 1', lines: '' }, { sql: '\n SELECT 2', lines: '' }]);
  connection.close();
});
