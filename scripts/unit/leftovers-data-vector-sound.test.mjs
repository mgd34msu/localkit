import assert from 'node:assert/strict';
import test from 'node:test';
import { sheetColumns, textHint } from '../../src/shared/sheet-sql.js';
import { createCalculator } from '../../src/shared/formulas.js';

const rows = [['Jan', '120', '1.5', '2024-03-05', '3'], ['Feb', '98', '2', '2024-04-05', '4']];
const own = createCalculator(rows, 5), columns = sheetColumns(['Month', 'Units', 'Unit price', 'Day', 'a"b'], own.column, own.shown);
// Messages as DuckDB writes them. `at` is the part of the query at which ^ points.
const refused = (query, at, call) => textHint(`Binder Error: No function matches the given name and argument types '${call}'. You might need to add explicit type casts.\n\tCandidate functions:\n\t${call.split('(')[0]}(VARCHAR) -> BIGINT\n\n\nLINE 1: ${query}\n${' '.repeat(8 + query.indexOf(at))}^`, columns);
const unread = (query, text) => textHint(`Conversion Error: Could not convert string '${text}' to INT64\n\nLINE 1: ${query}\n${' '.repeat(8 + query.indexOf(`'${text}'`))}^`, columns);

test('a query with a text function on a column that is not text gets a hint for that column', () => {
  assert.deepEqual(columns.map(({ type }) => type.sql), ['VARCHAR', 'BIGINT', 'DOUBLE', 'DATE', 'BIGINT']);
  assert.equal(refused("SELECT * FROM data WHERE Units LIKE '1%'", 'LIKE', '~~(BIGINT, STRING_LITERAL)'), 'Units has whole numbers. For text functions write CAST(Units AS VARCHAR).');
  assert.equal(refused('SELECT "a""b", length(units) FROM data', 'length', 'length(BIGINT)'), 'Units has whole numbers. For text functions write CAST(Units AS VARCHAR).');
  assert.equal(refused('SELECT Units, length("a""b") FROM data', 'length', 'length(BIGINT)'), '"a""b" has whole numbers. For text functions write CAST("a""b" AS VARCHAR).');
  assert.equal(refused('SELECT upper("Unit price") FROM data', 'upper', 'upper(DOUBLE)'), '"Unit price" has numbers. For text functions write CAST("Unit price" AS VARCHAR).');
  assert.equal(refused('SELECT Units, length(Day) FROM data', 'length', 'length(DATE)'), 'Day has dates. For text functions write CAST(Day AS VARCHAR).');
});
test('numbers compared with a text get a hint, and empty cells their own', () => {
  assert.equal(unread("SELECT * FROM data WHERE Units <> 'abc'", 'abc'), 'Units has whole numbers. To compare it with text write CAST(Units AS VARCHAR).');
  assert.equal(unread("SELECT * FROM data WHERE Units <> ''", ''), 'Units has whole numbers. To find empty cells write Units IS NULL.');
});
test('other messages stay without a hint', () => {
  assert.equal(refused('SELECT sum(Month), Units FROM data', 'sum', 'sum(VARCHAR)'), '');
  // CAST(Units AS VARCHAR) inside of sum() would not help.
  assert.equal(refused('SELECT substr(sum(Units), 1, 1) FROM data', 'substr', 'substr(HUGEINT, INTEGER_LITERAL, INTEGER_LITERAL)'), '');
  assert.equal(refused('SELECT length(42) FROM data', 'length', 'length(INTEGER_LITERAL)'), '');
  for (const message of ['', 'Parser Error: syntax error at or near "SELEC"\n\nLINE 1: SELEC Units\n        ^', 'The query was stopped.']) assert.equal(textHint(message, columns), '');
});
