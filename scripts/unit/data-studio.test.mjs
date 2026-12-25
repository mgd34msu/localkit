// The tables of Data Studio: names in queries, sheets with a cell far to the right, and formulas in rows that end early.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { writeDelimited } from '../../src/shared/delimited.js';
import { arrowColumns, cellText, loadFiles, stayLocal, valueText } from '../../src/shared/duck-tables.js';
import { createCalculator, keepUsed, takeFormulas } from '../../src/shared/formulas.js';
import { nameInQuery, sheetColumns, textHint } from '../../src/shared/sheet-sql.js';
import { columnsWithText, readWorkbook, typedRows, writeWorkbook } from '../../src/shared/sheets.js';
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
