// Files that Data Studio opens and writes, and blocks of cells from other programs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { findSeparator, readDelimited, readSeparated, withoutOuterBlanks, writeDelimited } from '../../src/shared/delimited.js';
import { createCalculator } from '../../src/shared/formulas.js';
import { markdownTable } from '../../src/shared/render.js';
import { jsonCells, recordsText } from '../../src/shared/table-files.js';

test('LK-780 every cell comes back from CSV and TSV, whatever it holds', () => {
  const cells = ['a\tb', 'p\rq', 'x\ny', 'r\r\ns', 'say "hi"', '"', '1,50', 'a;b', 'c|d', '', ' ', 'Отчёт', '売上', '12345678901234567890', "'"];
  for (const separator of [',', '\t', ';', '|']) {
    for (const rows of [[cells, cells.toReversed()], cells.map(cell => [cell, 'end']), cells.map(cell => ['', cell]), cells.map(cell => [cell])]) {
      assert.deepEqual(readDelimited(writeDelimited(rows, separator), separator), rows, JSON.stringify([separator, rows.length]));
    }
  }
  // As Python's csv module writes them
  assert.equal(writeDelimited([['tab\there', 'x'], ['cr\ronly', '1,5'], ['q"q', '']], '\t'), '"tab\there"\tx\n"cr\ronly"\t1,5\n"q""q"\t');
  assert.equal(writeDelimited([['tab\there', 'x'], ['cr\ronly', '1,5']]), 'tab\there,x\n"cr\ronly","1,5"');
  assert.equal(writeDelimited([['n'], [''], ['a;b']]), 'n\n""\n"a;b"');
});
test('LK-780 quotes without a partner and text around quotes are read as they were', () => {
  assert.deepEqual(readDelimited('a,b\n"x,1\ny,2', ','), [['a', 'b'], ['"x', '1'], ['y', '2']]);
  assert.deepEqual(readDelimited('"a, b" ,c\n5" pipe,"x"', ','), [['a, b ', 'c'], ['5" pipe', 'x']]);
  assert.deepEqual(readDelimited('a,\r\n,b\r\n\r\n""\r\r\n1,', ','), [['a', ''], ['', 'b'], [], [''], [], ['1', '']]);
  assert.deepEqual(readDelimited('a,b\n1,2\n3,4', ',', { limit: 2 }), [['a', 'b'], ['1', '2']]);
});
test('LK-379 cells on the clipboard are split as a spreadsheet does', () => {
  const read = text => readDelimited(text, '\t', { pasted: true });
  assert.deepEqual(read('1\t2\r\n3\t4\r\n'), [['1', '2'], ['3', '4']]);
  assert.deepEqual(read('"one\ntwo"\tb\r\n'), [['one\ntwo', 'b']]);
  assert.deepEqual(read('"five" stars\t"x"y"\n\t"say ""hi"""\n'), [['"five" stars', '"x"y"'], ['', 'say "hi"']]);
});
test('LK-378 the separator of a file is found', () => {
  for (const [text, expected] of [
    ['Name;Preis;Ort\nBrot;1,50;Köln\nMilch;0,99;Ulm\n', ';'], ['Artikel;Menge\nTee;2\n', ';'], ['Preis, netto;Ort\n1,50;Köln\n', ';'],
    ['Nummer;Ort\n1;"a;b"\n2;Ulm', ';'], ['a|b\n1|x,y\n', '|'], ['a\tb\nx,y\t2\n', '\t'], ['Last, First\tAge\nLovelace, Ada\t36\nTuring, Alan\t41\t\n', '\t'],
    ['a,b\n1,x;y;z\n2,"p;q"\n', ','], ['Name,Tags (a;b)\nAda,x;y\nBob,z\n', ','], ['id,list a;b;c\n1,x;y;z\n', ','], ['a, b, c\n1, 2, 3\n', ','], ['1,2,3\n4,5,6\n', ','],
    ['skills\nhtml;css\njs;ts\n', ','], ['note\nHello, world\n', ','], ['x', ','], ['', ','],
    // The first 64 KB end in the middle of a row.
    ['a;b;c\n' + 'some words;1,5;x\n'.repeat(6000), ';'], ['a;b\n' + `"${'long, '.repeat(9000)}";1\n`.repeat(3), ';'],
  ]) assert.equal(findSeparator(text), expected, text.slice(0, 60));
  assert.deepEqual(readSeparated('sep=;\r\na;b\r\n1,5;x\r\n'), { rows: [['a', 'b'], ['1,5', 'x']], separator: ';' });
  assert.deepEqual(readSeparated('sep=;\r\na;b\r\n1,5;x\r\n', ','), { rows: [['a;b'], ['1', '5;x']], separator: ',' });
});
test('LK-376 blank rows stay between other rows only', () => {
  assert.deepEqual(readSeparated('\n\na\n1\n\n3\n\n\n').rows, [['a'], ['1'], [], ['3']]);
  assert.deepEqual(readSeparated('a\n1\n""\n').rows, [['a'], ['1'], ['']]);
  assert.deepEqual(readSeparated('\r\n\r\n').rows, []);
  assert.deepEqual(withoutOuterBlanks([['', ''], ['a', ''], ['', ''], ['', 'b'], []]), [['a', ''], ['', ''], ['', 'b']]);
});
test('LK-074 LK-788 JSON becomes cells with everything it holds', () => {
  const read = (value, options) => jsonCells(typeof value === 'string' ? value : JSON.stringify(value), options);
  assert.deepEqual(read([{ id: 1, tags: ['a', 'b'], addr: { city: 'London' }, ok: true, no: null }, { id: 2, more: 'x' }]),
    [['id', 'tags', 'addr', 'ok', 'no', 'more'], ['1', '["a","b"]', '{"city":"London"}', 'true', '', ''], ['2', '', '', '', '', 'x']]);
  assert.deepEqual(read([1, 'two', null, [3]]), [['value', 'col1'], ['1', ''], ['two', ''], ['', ''], ['', '3']]);
  assert.deepEqual(read([['a', { k: 1 }], [1, 2]]), [['a', '{"k":1}'], ['1', '2']]);
  assert.deepEqual(read({ a: 1 }), [['a'], ['1']]);
  assert.deepEqual(read('[{"id":12345678901234567890,"n":{"x":9007199254740993},"d":0.12345678901234567890}]'), [['id', 'n', 'd'], ['12345678901234567890', '{"x":9007199254740993}', '0.12345678901234567890']]);
  assert.deepEqual(read('{"a":1}\r\n{"a":2}\r\n\r\n', { byLine: true }), [['a'], ['1'], ['2']]);
  assert.deepEqual(read('5\n\n{"a":[1]}\n', { byLine: true }), [['value', 'a'], ['5', ''], ['', '[1]']]);
  assert.throws(() => read('{"a":1}\n{"a"\n', { byLine: true }), /Line 2/);
  assert.throws(() => read('[]'), /no records/);
});
test('LK-371 the JSON export keeps repeated headers and their order', () => {
  const read = (...table) => JSON.parse(recordsText(...table));
  assert.deepEqual(read(['Name', 'Score', 'Score'], [['Bob', '7', '8']]), [{ Name: 'Bob', Score: 7, Score_2: 8 }]);
  assert.deepEqual(read(['a', 'a', 'a_2', 'a', ''], [['1', '2', '3', '4', '5']]), [{ a: 1, a_3: 2, a_2: 3, a_4: 4, col5: 5 }]);
  assert.deepEqual(read(['x'], []), []);
  const text = recordsText(['City', '2024', '2023', '__proto__'], [['Köln', '0.12345678901234567890', '', 'p']]);
  assert.equal(text, '[\n  {\n    "City": "Köln",\n    "2024": 0.12345678901234567890,\n    "2023": null,\n    "__proto__": "p"\n  }\n]');
});
test('LK-787 a Markdown table stays whole with bars, backslashes and line breaks', async () => {
  const { marked } = await import('marked');
  const cells = [['a|b', 'c'], ['line1\nline2', 'x|y'], ['a\\|b', '1'], ['p\rq', 'r\r\ns']], text = markdownTable(cells, { aligned: false });
  assert.equal(text.split('\n')[1], '| --- | --- |');
  const [table, ...rest] = marked.lexer(text);
  assert.equal(rest.length, 0);
  assert.deepEqual([table.header, ...table.rows].map(row => row.map(cell => cell.text)), [['a|b', 'c'], ['line1<br>line2', 'x|y'], ['a\\\\|b', '1'], ['p<br>q', 'r<br>s']]);
});
test('LK-062 results go into files with 15 digits, and typed numbers and whole numbers unchanged', () => {
  const rows = [['19.9', '=A1*3', '=0.1+0.2', '0.30000000000000004', '=9007199254740991+0', '=1/3', '=2/3000000000']], own = createCalculator(rows, 7);
  assert.deepEqual(rows[0].map((_, c) => own.exact(0, c)), ['19.9', '59.7', '0.3', '0.30000000000000004', '9007199254740991', '0.333333333333333', '6.66666666666667e-10']);
  assert.equal(own.value(0, 1), 19.9 * 3);
});
