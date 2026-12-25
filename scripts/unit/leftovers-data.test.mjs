// Small faults in the data tools, converters and business tools: opened text files in other encodings, JSON and CSV files in
// DuckDB, amounts and dates, line numbers in messages, YAML, TOML and XML, wide workbooks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readTOML, writeYAML } from '../../src/shared/config-text.js';
import { evenLineEnds, readSeparated } from '../../src/shared/delimited.js';
import { arrowColumns, cellText, loadFiles, statementKind, statementsOf, stayLocal } from '../../src/shared/duck-tables.js';
import { datesToEvents } from '../../src/shared/ics.js';
import { readAmounts } from '../../src/shared/numbers.js';
import { readWorkbook } from '../../src/shared/sheets.js';
import { jsonCells, jsonRecords, readTable } from '../../src/shared/table-files.js';

const load = async name => (await import(`../../src/tools/${name}.js`)).tools;
const run = async (name, id, values = {}, helpers = {}) => {
  const tool = (await load(name))[id];
  return tool.run({ ...Object.fromEntries(tool.fields.map(field => [field.id, field.type === 'files' ? [] : field.value])), ...values }, { progress() {}, ...helpers });
};
const file = (name, contents, encoding = 'utf8') => new File([Buffer.from(contents, encoding)], name);
const python = (code, input) => { const { status, stdout, stderr } = spawnSync('python3', ['-c', code], { input, encoding: 'utf8' }); assert.equal(status, 0, stderr); return stdout; };
const hasYaml = spawnSync('python3', ['-c', 'import yaml']).status === 0;

// --- Text files in other encodings ---
test('tools with an "Open file" field read Windows-1252 and say so', async () => {
  const assumed = /not valid UTF-8 .* read as Windows-1252/;
  for (const [module, id, name, contents, values] of [
    ['data', 'csv-to-json', 'a.csv', 'Name;Stadt\nZoë;Köln\n'], ['data', 'csv-studio', 'a.csv', 'Name;Stadt\nZoë;Köln\n'], ['data', 'json-formatter', 'a.json', '{"a":"Köln"}'], ['data', 'json-formatter', 'a.jsonl', '{"a":"Köln"}\n{"a":1}\n'],
    ['data', 'yaml-studio', 'a.yaml', 'a: Köln\n'], ['data', 'toml-converter', 'a.toml', 'a = "Köln"\n'], ['data', 'geojson-studio', 'a.geojson', '{"type":"Feature","properties":{"name":"Köln"},"geometry":{"type":"Point","coordinates":[1,2]}}', { mode: 'Points to CSV' }],
    ['utilities', 'ics-parser', 'a.ics', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Köln\r\nDTSTART:20260115T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR'],
    ['homelab', 'compose-analyzer', 'c.yaml', 'services:\n  köln:\n    image: a:1\n'], ['developer', 'har-viewer', 'a.har', '{"log":{"entries":[{"request":{"url":"Köln"},"response":{"status":200}}]}}'],
  ]) {
    const result = await run(module, id, { ...values, files: [file(name, contents, 'latin1')] });
    const shown = JSON.stringify([result.text, result.table, result.tree]) + (await Promise.all((result.files ?? []).map(({ blob }) => blob.text()))).join();
    assert.match(shown.toLowerCase(), /köln/, id);
    assert.ok(!shown.includes('\ufffd'), id);
    assert.match(result.notes.join(), assumed, id);
    const usual = await run(module, id, { ...values, files: [file(name, contents)] });
    assert.ok(!(usual.notes ?? []).some(note => assumed.test(note)), id);
  }
  const wide = await run('data', 'csv-to-json', { files: [new File([Buffer.from('\ufeffName\tStadt\nZoë\tKöln\n', 'utf16le')], 'u.csv')] });
  assert.deepEqual(JSON.parse(wide.text), [{ Name: 'Zoë', Stadt: 'Köln' }]);
});

// --- DuckDB ---
globalThis.XMLHttpRequest ??= class { open() {} send() { this.status = 0; } };
const duckFile = name => fileURLToPath(new URL('../../node_modules/@duckdb/duckdb-wasm/dist/' + name, import.meta.url));
const duck = createRequire(import.meta.url)(duckFile('duckdb-node-blocking.cjs'));
let engine;
async function duckSql(files, sql = 'SELECT * FROM data') {
  engine ??= duck.createDuckDB({ mvp: { mainModule: duckFile('duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: duckFile('duckdb-eh.wasm'), mainWorker: '' } }, new duck.VoidLogger(), duck.NODE_RUNTIME).then(async made => { await made.instantiate(() => {}); return made; });
  const db = await engine;
  db.reset();
  db.open({});
  const connection = db.connect();
  const query = async text => {
    const table = connection.query(text), columns = arrowColumns(table);
    return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => columns.map(column => column[i])) };
  };
  await stayLocal(query);
  // In the page the bytes move to a worker and are gone here.
  const register = async (name, bytes) => { db.registerFileBuffer(name, bytes.slice()); bytes.fill(0); };
  const { notes } = await loadFiles({ query, register, drop: async name => db.dropFile(name) }, Object.entries(files).map(([name, contents]) => new File([contents], name)));
  const { headers, rows } = await query(sql);
  return { notes, headers, rows: rows.map(row => row.map(cellText)) };
}
test('DuckDB gets nested JSON values with brackets, quotes and backslashes unchanged', async () => {
  const values = [
    [{ id: 1, user: { name: 'Ada', profile: { bio: 'curly hair :}' } } }], [{ v: { tags: ['a]b', 'c'] } }], [{ v: [{ end: '}', start: '{' }, { end: '2', start: '3' }] }], [{ v: [['a]', "it's"], [], ['"b" \\ {', null]] }],
    [{ v: { 'k}[1]': { "o'k": ['(', ' , '] } } }, { v: null }, { v: { 'k}[1]': null } }], [{ v: { a: { b: '\ue000}' } } }], [{ v: [[{ x: 1.5, day: '2024-01-02', y: 'NULL' }, { x: null, day: null, y: '}' }]] }],
  ];
  for (const records of values) {
    const { notes, headers, rows } = await duckSql({ 'a.json': JSON.stringify(records) });
    assert.deepEqual(rows.map(row => JSON.parse(row[headers.length - 1] || 'null')), records.map(record => Object.values(record).at(-1)), JSON.stringify(records));
    assert.deepEqual(notes, []);
  }
  const { rows } = await duckSql({ 'a.json': '[{"v":{"p":{"bio":":}","n":4}}}]' }, 'SELECT v.p.bio, v.p.n + 1, typeof(v) FROM data');
  assert.deepEqual(rows, [[':}', '5', 'STRUCT(p STRUCT(bio VARCHAR, n BIGINT))']]);
});
test('DuckDB finds the columns of CSV files with missing cells and mixed line ends', async () => {
  const short = await duckSql({ 'a.csv': 'Name,City,Qty\nAda,Oslo,1\nLin,Rome\nMo,Lima,3\n' }, 'SELECT *, typeof(Qty) FROM data');
  assert.deepEqual(short.rows, [['Ada', 'Oslo', '1', 'BIGINT'], ['Lin', 'Rome', '', 'BIGINT'], ['Mo', 'Lima', '3', 'BIGINT']]);
  assert.deepEqual(short.notes, ['a.csv: 1 row has fewer cells than the first one. The missing cells are empty.']);
  const long = await duckSql({ 'a.csv': 'a,b\n1,2\n3,4,5\n6,7\n' });
  assert.deepEqual([long.headers.length, long.rows[1]], [3, ['3', '4', '5']]);
  assert.match(long.notes.join(), /1 row has more cells/);
  const mixed = await duckSql({ 'a.csv': 'name,qty\r\nAda,1\nLin,2\r\n"a\r\nb",3\n' });
  assert.deepEqual([mixed.headers, mixed.rows, mixed.notes], [['name', 'qty'], [['Ada', '1'], ['Lin', '2'], ['a\r\nb', '3']], []]);
  // One column of sentences stays one column.
  assert.deepEqual((await duckSql({ 'a.csv': 'Comment\nhello, world\nfoo\n' })).rows, [['hello, world'], ['foo']]);
});
test('DuckDB finds the columns when most rows are short, the header is short or a title stands above', async () => {
  const table = async csv => { const { notes, headers, rows } = await duckSql({ 'a.csv': csv }); return [headers, rows, notes.map(note => note.replace('a.csv: ', ''))]; };
  const fewer = count => `${count} have fewer cells than the first one. The missing cells are empty.`.replace('1 row have', '1 row has'), more = '1 row has more cells than the first one. The extra cells are in columns of their own.';
  assert.deepEqual(await table('Name,City\nAda,Oslo\nLin,Rome,9\nMo,Lima\n'), [['Name', 'City', 'col3'], [['Ada', 'Oslo', ''], ['Lin', 'Rome', '9'], ['Mo', 'Lima', '']], [more]]);
  assert.deepEqual(await table('Name,City\nAda,Oslo\nLin,Rome,\nMo,Lima\n'), [['Name', 'City', 'col3'], [['Ada', 'Oslo', ''], ['Lin', 'Rome', ''], ['Mo', 'Lima', '']], [more]]);
  assert.deepEqual((await table('col3,b\nx,y\nz,x,w\n'))[0], ['col3', 'b', 'col3_2']);
  // The first row is data here.
  assert.deepEqual((await table('1,2\n3,4\n5,6,7\n')).slice(0, 2), [['column0', 'column1', 'column2'], [['1', '2', ''], ['3', '4', ''], ['5', '6', '7']]]);
  assert.deepEqual(await table('a,b,c\n1,2\n3,4\n5,6\n'), [['a', 'b', 'c'], [['1', '2', ''], ['3', '4', ''], ['5', '6', '']], [fewer('3 rows')]]);
  assert.deepEqual(await table('Name,City,Qty\nAda,Oslo\nLin,Rome\nMo,Lima,3\n'), [['Name', 'City', 'Qty'], [['Ada', 'Oslo', ''], ['Lin', 'Rome', ''], ['Mo', 'Lima', '3']], [fewer('2 rows')]]);
  const left = count => `DuckDB left out the first ${count === 1 ? 'line' : count + ' lines'}, because the columns differ from the lines below.`;
  assert.deepEqual(await table('Report 2024\n\nName,City,Qty\nAda,Oslo,1\nLin,Rome\nMo,Lima,3\n'), [['Name', 'City', 'Qty'], [['Ada', 'Oslo', '1'], ['Lin', 'Rome', ''], ['Mo', 'Lima', '3']], [left(2), fewer('1 row')]]);
  assert.deepEqual(await table('Report, 2024\nName;City;Qty\nAda;Oslo;1\nLin;Rome\nMo;Lima;3\n'), [['Name', 'City', 'Qty'], [['Ada', 'Oslo', '1'], ['Lin', 'Rome', ''], ['Mo', 'Lima', '3']], [left(1), fewer('1 row')]]);
  // DuckDB alone would skip the names here.
  assert.deepEqual(await table('Report\nName,Qty\nAda,1\nMo,2,x\n'), [['Name', 'Qty', 'col3'], [['Ada', '1', ''], ['Mo', '2', 'x']], [left(1), more]]);
  assert.deepEqual((await table('Name,Qty\nAda,1,5\nMo,2,6\n')).slice(0, 2), [['Name', 'Qty', 'col3'], [['Ada', '1', '5'], ['Mo', '2', '6']]]);
  assert.deepEqual(await table('Report, 2024\nName,City,Qty\nAda,Oslo,1\nMo,Lima,3\n'), [['Name', 'City', 'Qty'], [['Ada', 'Oslo', '1'], ['Mo', 'Lima', '3']], [left(1)]]);
  assert.deepEqual(await table('Account,123\nPeriod,2024\n\nDate,Text,Amount\na,b,1\n'), [['Date', 'Text', 'Amount'], [['a', 'b', '1']], [left(3)]]);
  assert.deepEqual((await table('Name,City,Qty\nAda,Oslo\nLin,Rome\nMo,Lima,3,x\n')).slice(0, 2), [['Name', 'City', 'Qty', 'col4'], [['Ada', 'Oslo', '', ''], ['Lin', 'Rome', '', ''], ['Mo', 'Lima', '3', 'x']]]);
  assert.deepEqual(await table('note\nhello, world\nfoo\nbar, baz, x\n'), [['note'], [['hello, world'], ['foo'], ['bar, baz, x']], []]);
  await assert.rejects(table('a,b\n1,2\n3,4' + ','.repeat(5000) + 'x\n5,6\n7,8\n'), /^Error: DuckDB could not read a\.csv: One row has 5,002 cells, and the first one 2\. Shorten the long row/);
  // Without columns a note says why, but not for sentences.
  const [headers, , notes] = await table('a,b,c\n1\n2\n3\n');
  assert.deepEqual([headers, notes], [['a,b,c'], ['DuckDB found only one column, although the first line holds commas. To get columns, give every line as many commas as the first one.']]);
  assert.deepEqual(await table('Comment\nhello, world\nfoo\nbar, baz\nqux, x\n').then(([headers, rows]) => [headers.length, rows.length]), [1, 4]);
  assert.deepEqual(await table('Comment\nhello, world\nfoo\n'), [['Comment'], [['hello, world'], ['foo']], []]);
  assert.deepEqual(await table('name\r\nAda\nLin\r\n'), [['name'], [['Ada'], ['Lin']], []]);
});
test('DuckDB keeps rows and cells with # and says how many comments it leaves out', async () => {
  const table = async csv => { const { notes, headers, rows } = await duckSql({ 'a.csv': csv }); return [headers, rows, notes]; };
  for (const [csv, separator] of [['id,act\n#1,Ada\n#2,merge\n3,Mo', ','], ['Nr;Kanal\n1;#a\n#2;b\n3;c', ';'], ['id,name\n1,Ada #1\n2,Lin\n# total,2', ','], ['#id,name\n1,Ada\n#2,Lin', ',']]) {
    const [head, ...rows] = csv.split('\n').map(line => line.split(separator));
    assert.deepEqual(await table(csv + '\n'), [head, rows, []], csv);
  }
  assert.deepEqual(await table('id,name\n1,"Ada #1"\n#2,"x"\n'), [['id', 'name'], [['1', 'Ada #1'], ['#2', 'x']], []]);
  const out = 'were left out as comments.';
  assert.deepEqual(await table('# note, one, two\n# b\nid,name\n1,Ada\n#2,Lin\n# end\n'), [['id', 'name'], [['1', 'Ada'], ['#2', 'Lin']], [`a.csv: 3 lines starting with # ${out}`]]);
  // With a comment below the first line DuckDB takes quotation marks for characters of the cells.
  for (const csv of ['"name","town"\n"Ada","Oslo"\n# c\n"Lin","Rome"\n', '"name","town"\n"Ada","Oslo"\n"Lin","Rome"\n# c\n', 'name,town\n"Ada",Oslo\n# c\nLin,"Rome"\n', '"name","town"\r\n"Ada","Oslo"\r\n# c\r\n"Lin","Rome"\r\n']) {
    assert.deepEqual(await table(csv), [['name', 'town'], [['Ada', 'Oslo'], ['Lin', 'Rome']], ['a.csv: 1 line starting with # was left out as a comment.']], csv);
    assert.deepEqual((await duckSql({ 'a.csv': csv }, `SELECT "town" FROM data WHERE "name" = 'Lin'`)).rows, [['Rome']], csv);
  }
  assert.deepEqual((await table('size,n\n3" pipe,1\n# c\n4" pipe,2\n'))[1], [['3" pipe', '1'], ['4" pipe', '2']]);
  assert.deepEqual((await duckSql({ 'a.csv': 'a,b\n1,2\n# c\n3,4\n# d, e, f\n5,6\n' }, 'SELECT sum(a), sum(b) FROM data')), { notes: [`a.csv: 2 lines starting with # ${out}`], headers: ['sum(a)', 'sum(b)'], rows: [['9', '12']] });
});
test('DuckDB names the order of dates that can be read in two ways', async () => {
  const notes = async (csv, name = 'a.csv') => (await duckSql({ [name]: csv })).notes.join();
  assert.match(await notes('Date,Sales\n01/01/2024,10\n02/01/2024,20\n'), /^a\.csv: dates such as 02\/01\/2024 can be read in more than one order\. They were read as day\/month\/year, here as 2024-01-02\..* make_date\(year\("Date"\), day\("Date"\), month\("Date"\)\)/);
  assert.match(await notes('t,n\n01/02/2024 10:00:00,1\n'), /dates such as 01\/02\/2024 10:00:00/);
  assert.match(await notes('d,n\n01/02/24,x\n'), /01\/02\/24 .* year\/month\/day, here as 2001-02-24/);
  for (const csv of ['d,n\n01/13/2024,1\n02/01/2024,2\n', 'd,n\n2024-01-02,1\n', 'd,n\n01.02.2024,1\n', 'd,n\n02/02/2024,1\n', 'a,b\n01/02/2024,13/02/2024\n']) assert.equal(await notes(csv), '', csv);
  const swapped = await duckSql({ 'a.csv': 'Date,n\n02/01/2024,1\n' }, 'SELECT make_date(year("Date"), day("Date"), month("Date")) FROM data');
  assert.deepEqual(swapped.rows, [['2024-02-01']]);
});
test('a query is split at the semicolons between statements only', () => {
  const list = sql => statementsOf(sql).map(statement => statement.sql.trim());
  assert.deepEqual(list(`SELECT ';' a; SELECT $$;$$, "a;b" -- x;y\n; /* only; */ ; SELECT e'\\';' ;`), ["SELECT ';' a", 'SELECT $$;$$, "a;b" -- x;y', "SELECT e'\\';'"]);
  assert.deepEqual(list("SELECT 'it''s; one'"), ["SELECT 'it''s; one'"]);
  assert.deepEqual(list(' ; -- nothing'), []);
  assert.deepEqual(list("/* a /* b */ ; */ SELECT 1; SELECT 2 /* ' /**/ ; /*/ */ ; */; SELECT 3 /* /* */ ;"), ['/* a /* b */ ; */ SELECT 1', "SELECT 2 /* ' /**/ ; /*/ */ ; */", 'SELECT 3 /* /* */ ;']);
  assert.equal(list(`INSERT INTO t VALUES ${"(1,'a;b'),".repeat(5e5)}(2,'x'); SELECT 1`).length, 2);
});
test('the kind of a statement does not depend on words in its texts, names and comments', async () => {
  const kinds = {
    read: ["SELECT count(*) FROM data WHERE act = 'update'", 'SELECT id AS "delete" FROM data', "SELECT'insert' AS b", '-- merge\nSELECT 1 /* delete */', 'SELECT update, delete FROM t', "((SELECT 'insert'))", '/* a /* b */ insert */ SELECT 1 AS z', 'FROM t', "VALUES ('merge')", 'PIVOT t ON act', 'PIVOT_WIDER t ON act',
      "WITH a AS (SELECT 'update' AS \"insert\") SELECT * FROM a", 'WITH a(delete) AS (SELECT 1), "b)" AS MATERIALIZED (SELECT delete FROM a) SELECT delete FROM "b)"', 'WITH a AS (SELECT 1) (SELECT * FROM a)', 'WITH a AS (SELECT (1)) FROM a', '(WITH a AS (SELECT 1) SELECT * FROM a)',
      'WITH RECURSIVE t(k, n) USING KEY (k) AS (SELECT 1, 1 UNION SELECT k, n + 1 FROM t WHERE n < 3) SELECT * FROM t'],
    table: ["INSERT INTO t VALUES ('ok') RETURNING m", 'WITH a AS (SELECT 1) DELETE FROM t RETURNING *'],
    open: ['EXPLAIN SELECT 1', 'EXPLAIN ANALYZE INSERT INTO t VALUES (1)', 'EXECUTE p', 'CALL pragma_version()', 'PRAGMA threads=1'],
    '': ["INSERT INTO t VALUES ('returning')", 'UPDATE t SET "returning" = 1', 'WITH a AS (SELECT 1 AS x) INSERT INTO t SELECT x FROM a', 'WITH a AS (SELECT 1 AS x), b AS (FROM a)\nMERGE INTO t USING b ON (n = x) WHEN MATCHED THEN DELETE', 'CREATE TABLE q AS SELECT 1', 'SET threads = 1', "PREPARE p AS SELECT 'select'", 'PREPARE i AS INSERT INTO t(n) VALUES (1) RETURNING n'],
  };
  for (const [kind, list] of Object.entries(kinds)) for (const sql of list) assert.equal(statementKind(sql), kind, sql);
  // The engine itself says which of them only give Count or Success.
  for (const sql of [...kinds.read, ...kinds['']]) {
    const setup = "CREATE TABLE t(act VARCHAR, \"returning\" INT, n INT, \"update\" INT, \"delete\" INT, id INT); INSERT INTO t VALUES ('a', 1, 1, 1, 1, 1); CREATE OR REPLACE VIEW data AS SELECT * FROM t; ";
    const { headers } = await duckSql({ 'a.csv': 'x\n1\n' }, setup + sql.replace('INTO t VALUES (\'returning\')', "INTO t(act) VALUES ('returning')").replace('INTO t SELECT', 'INTO t(n) SELECT'));
    assert.equal(/^(?:Count|Success)$/.test(headers.join()), statementKind(sql) === '', sql);
  }
});

// --- Amounts, columns and line numbers ---
test('whole amounts such as 120.- are positive, and a minus sign at the end still counts', async () => {
  const read = cells => readAmounts(cells).map(({ value }) => Number(value));
  assert.deepEqual(read(['120.-', 'CHF 1200.-', "1'200.-", '120.–', '80.-- CHF', '-120.-', '1200-', '1200.00-']), [120, 1200, 1200, 120, 80, -120, -1200, -1200]);
  assert.deepEqual(read(['5,-', '1.200,-']), [5, 1200]);
  assert.deepEqual(read(['1.200.-', 'EUR 1.234.200.--', '1,200.-', '1,200,-', '-1.200.-', '120. -', "1'200.- CHF"]), [1200, 1234200, 1200, 1200, -1200, 120, 1200]);
  // The dash does not say which sign stands before decimals.
  assert.deepEqual(read(['120.-', '4,50', '1.250']), [120, 4.5, 1250]);
  assert.deepEqual(readAmounts(['12.50.-', '10.-20']).map(({ problem }) => problem), ['unreadable', 'unreadable']);
  const bank = await run('business', 'bank-statement-normalizer', { input: 'Date,Description,Amount\n2026-01-05,Miete,1200.-\n2026-01-06,Kaffee,4.50' });
  assert.deepEqual([bank.stats.Credits, bank.stats.Debits], [1204.5, 0]);
  assert.equal((await run('business', 'billable-report', { input: 'Client,Date,Hours,Rate\nAda,2026-01-05,2,80.-\nLin,2026-01-05,1,90.-' })).stats['Total billable'], '$250.00');
});
test('messages name the line of the file, and blank lines count', async () => {
  assert.throws(() => jsonRecords('{"a":1}\n\n{bad}', { byLine: true }), /^Error: Line 3: /);
  assert.throws(() => jsonCells('{"a":1}\r\n\r\n\r\n{bad}\r\n', { byLine: true }), /^Error: Line 4: /);
  await assert.rejects(run('data', 'json-formatter', { files: [file('a.jsonl', '{"a":1}\n\n{bad}')] }), /Line 3: /);
});
test('a first line such as sep=d is text', () => {
  assert.deepEqual(readSeparated('sep=d\na1b\nx\n').rows, [['sep=d'], ['a1b'], ['x']]);
  for (const sign of [';', '\t', '|', '^', ']', '\\', '-', '#']) assert.deepEqual(readSeparated(`sep=${sign}\na${sign}1\r\nb${sign}2`), { rows: [['a', '1'], ['b', '2']], separator: sign });
});
test('CSV files with mixed line ends keep their rows', async () => {
  assert.equal(evenLineEnds('a,"x\r\ny"\r\nb,"q""\r"\n5" pipe,1\r\nz\r'), 'a,"x\r\ny"\nb,"q""\r"\n5" pipe,1\nz\n');
  assert.equal(evenLineEnds('a\r\nb\r\n'), 'a\r\nb\r\n');
  const { columns } = await readTable(file('a.csv', 'name,qty\r\nAda,1\nLin,2\r\n'));
  assert.deepEqual(columns.map(({ name, values }) => [name, values]), [['name', ['Ada', 'Lin']], ['qty', [1, 2]]]);
  assert.deepEqual(JSON.parse((await run('data', 'csv-to-json', { files: [file('a.csv', 'name,qty\r\nAda,1\nLin,2\r\n')] })).text), [{ name: 'Ada', qty: '1' }, { name: 'Lin', qty: '2' }]);
});
test('split and merged columns get names that the table does not have yet', async () => {
  const split = await run('data', 'csv-split-column', { input: 'full,full_1\nA B,x', column: 'full', separator: ' ' });
  assert.deepEqual([split.text, split.note], ['full_1_2,full_2,full_1\nA,B,x', 'The table has columns with these names already, so the new ones are called full_1_2.']);
  assert.equal(JSON.parse((await run('data', 'csv-to-json', { input: split.text })).text).length, 1);
  assert.equal((await run('data', 'csv-merge-columns', { input: 'a,b\n1,2', columns: 'a,b', title: 'a' })).text, 'a,b,a_2\n1,2,1 2');
  assert.equal((await run('data', 'csv-merge-columns', { input: 'a,b\n1,2', columns: 'a,b', title: 'c' })).note, undefined);
});
test('Outlier Detector shows no distance when the IQR is 0', async () => {
  const { table, notes } = await run('data', 'outlier-detector', { input: 'id,score\n1,5\n2,5\n3,5\n4,5\n5,5\n6,9', column: 'score' });
  assert.deepEqual(table.rows, [[7, 9, '—']]);
  assert.match(notes.join(), /\(IQR\) is 0/);
  assert.deepEqual((await run('data', 'outlier-detector', { input: 'score\n1\n2\n3\n4\n100', column: 'score' })).notes, []);
});

// --- YAML, TOML, XML ---
test('a text of several lines on its own is YAML that other readers accept', { skip: !hasYaml }, async () => {
  for (const value of ['  lead\n x', 'a\nb', 'a\n', ' a\n\n  b  \n\n', 'long '.repeat(60) + '\nend', '---\nfoo', { a: 'x\ny' }]) {
    assert.deepEqual(JSON.parse(python('import yaml,sys,json; print(json.dumps(yaml.safe_load(sys.stdin.read())))', await writeYAML(value))), value);
  }
});
test('long decimals in a TOML list keep their digits behind a comment', async () => {
  const { a } = await readTOML('a = [\n  # first, [2\n  0.1234567890123456789,\n  0.1234567890123456789, # note\n # x = 1\n\n  0.1234567890123456789,\n]');
  assert.deepEqual(a.map(String), Array(3).fill('0.1234567890123456789'));
});
test('JSON to XML writes 40,000 records without putting a place together for each value', async () => {
  const input = JSON.stringify(Array.from({ length: 40000 }, (_, i) => ({ id: i, name: 'Name ' + i, tags: ['a', 'b'] })));
  const { text } = await run('devkit', 'json-to-xml', { input });
  assert.ok(text.endsWith('  <item>\n    <id>39999</id>\n    <name>Name 39999</name>\n    <tags>a</tags>\n    <tags>b</tags>\n  </item>\n</root>\n'));
  await assert.rejects(async () => run('devkit', 'json-to-xml', { input: '{"r":{"a":[{"b":1},{"b":"\\u0001"}]}}' }), /found in r\.a\[1\]\.b\./);
  await assert.rejects(async () => run('devkit', 'json-to-xml', { input: '[[1],["\\u0001"]]' }), /found in \$\.item\[1\]\.item\[0\]\./);
});

// --- Calendar and workbooks ---
test('a time range in a result ends at the time that is given', () => {
  const times = text => { const { events: [{ start, end }] } = datesToEvents(text); return [start, end].map(time => time instanceof Date ? time.toISOString().slice(0, 16) + 'Z' : time.slice(0, 16)); };
  for (const [text, start, end] of [
    ['January 5, 2026, 9:00 AM – 5:00 PM', '2026-01-05T09:00', '2026-01-05T17:00'], ['1/5/2026 2:00 – 3:30 PM', '2026-01-05T14:00', '2026-01-05T15:30'], ['2026-01-05 14:00-16:30', '2026-01-05T14:00', '2026-01-05T16:30'],
    ['2026-01-05 22:00 - 06:00', '2026-01-05T22:00', '2026-01-06T06:00'], ['1/5/2026 2:00 PM - 3:30', '2026-01-05T14:00', '2026-01-05T15:30'], ['1/5/2026 9:00 – 5:00', '2026-01-05T09:00', '2026-01-05T17:00'],
    ['1/5/2026 2:00 – 3:30 PM EST', '2026-01-05T19:00Z', '2026-01-05T20:30Z'], ['1/5/2026 2:00 PM EST - 3:30 PM EST', '2026-01-05T19:00Z', '2026-01-05T20:30Z'], ['2026-01-05 10:30 UTC-11:45 UTC', '2026-01-05T10:30Z', '2026-01-05T11:45Z'],
    ['2026-01-05 10:30 UTC - 11:30 PST', '2026-01-05T10:30Z', '2026-01-05T19:30Z'], ['1/5/2026 2:00 PM EST - 3:30 PM PST', '2026-01-05T19:00Z', '2026-01-05T23:30Z'], ['1/5/2026 5:00 PM +09:00 - 10:00 AM PST', '2026-01-05T08:00Z', '2026-01-05T18:00Z'],
    ['2026-01-05 22:00 UTC to 21:00 EST', '2026-01-05T22:00Z', '2026-01-06T02:00Z'], ['2026-01-05 10:30 UTC+1 - 13:30 UTC+2', '2026-01-05T09:30Z', '2026-01-05T11:30Z'], ['2026-01-05 10:30 UTC+1 - 11:30 UTC+1', '2026-01-05T09:30Z', '2026-01-05T10:30Z'],
    ['2026-01-05 10:30 CET - 12:00 CET', '2026-01-05T10:30', '2026-01-05T12:00'], ['2026-01-05 10:30 UTC - 11:30 CET', '2026-01-05T10:30Z', '2026-01-05T11:30Z'],
    ['2026-01-05 00:00-24:00', '2026-01-05T00:00', '2026-01-06T00:00'], ['2026-01-05 00:00 - 12:00', '2026-01-05T00:00', '2026-01-05T12:00'], ['1/5/2026 2:00 PM - 2:00', '2026-01-05T14:00', '2026-01-06T02:00'], ['2026-01-05 10:00-10:00', '2026-01-05T10:00', '2026-01-05T11:00'],
    ['2026-01-05 10:30', '2026-01-05T10:30', '2026-01-05T11:30'], ['January 5, 2026', '2026-01-05T09:00', '2026-01-05T10:00'], ['1/5/2026 10:30 - 1/6/2026', '2026-01-05T10:30', '2026-01-05T11:30'],
  ]) assert.deepEqual(times(text), [start, end], text);
  // An end whose zone is not known is named, for the message after the export.
  for (const [text, endless] of [['at 2026-01-05 10:30 UTC - 11:30 CET on', '2026-01-05 10:30 UTC - 11:30 CET'], ['2026-01-05 10:30 CET - 11:30 PST', '2026-01-05 10:30 CET - 11:30 PST'], ['2026-01-05 10:30 CET - 11:30 CET', undefined], ['2026-01-05 10:30 UTC - 11:30 PST', undefined]]) assert.equal(datesToEvents(text).endless, endless, text);
});
test('a workbook with one value in the last column opens without filling every row', async () => {
  const { default: ExcelJS } = await import('exceljs'), workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('Data');
  for (let i = 1; i <= 2000; i++) sheet.addRow([i, 'x']);
  sheet.getCell('XFD1').value = 'stray';
  const bytes = await workbook.xlsx.writeBuffer(), { sheets: [{ rows, uneven }] } = await readWorkbook(new Uint8Array(bytes));
  assert.deepEqual([uneven, rows[0].length, rows[0][16383], rows[1]], [true, 16384, 'stray', [2, 'x']]);
  const result = await run('data', 'spreadsheet-studio', { files: [new File([bytes], 'a.xlsx')] });
  assert.match(result.notes.join(), /16,384 columns wide/);
  assert.ok(result.files[0].blob.size < 100000);
});
