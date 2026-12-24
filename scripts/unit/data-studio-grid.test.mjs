// Unit tests for the formulas of Data Studio (src/shared/formulas.js), and for what src/shared/studio.js offers for large
// tables. The expected values come from LibreOffice 26, which calculated the same formulas over the same cells.
// Run: npm run test:unit
import assert from 'node:assert/strict';
import test from 'node:test';
import { columnIndex, columnName, createCalculator, fitNumber, inserting, moveReferences, numberIn, readFormula, removing, reordering, showValue } from '../../src/shared/formulas.js';
import { createHistory, undoKeys } from '../../src/shared/studio.js';

// Puts formulas into a column of their own, below and right of the cells, and gives their results.
const CELLS = [
  ['10', 'x', '2024-03-05', '09:30', '1,200', '12%', '', '0.1', '=A1/A3', '3'],
  ['20', '', '2024-03-08', '17:45', '$50', '50%', ' ', '0.2', '=I1+1', '-7'],
  ['', 'z', '2024-02-01', '00:15', '-50', '', '', '-0.3', '=B1*2', '0'],
  ['7', 'q', '2024-03-05 12:30', '30:15', '-$5', '5%', '', '1e-7', '=SUM(A1:A5)', '123456789012345'],
  ['5', 'r', '', '01:05:30', '100', '', '', '0.00004', '=I4*2', '4.35'],
];
const plain = value => value?.kind === 'error' ? value.text : typeof value === 'object' && value ? value.number : value;
const results = (formulas, cells = CELLS) => {
  const rows = [...cells, ...formulas.map(formula => [...Array(20).fill(''), '=' + formula])];
  const calculator = createCalculator(rows, 21);
  return formulas.map((_, i) => plain(calculator.value(cells.length + i, 20)));
};
const sheet = (rows, width = Math.max(...rows.map(row => row.length))) => createCalculator(rows, width);
const near = (value, expected) => typeof value === 'number' && typeof expected === 'number' ? Math.abs(value - expected) <= Math.abs(expected) * 1e-15 : value === expected;

// [formula, result in LibreOffice]
const LIBREOFFICE = [
  ['1/3', 0.3333333333333333], ['1/3*3000', 1000], ['A1/30000', 0.0003333333333333333], ['A1/30000*30000', 10], ['SUM(A1:A5)', 42],
  ['sum(a1:a5)', 42], ['AVERAGE(A1:A5)', 10.5], ['MIN(A1:A5)', 5], ['MAX(A1:A5)', 20], ['COUNT(A1:A5)', 4], ['COUNTA(A1:A5)', 4], ['COUNT(B1:B5)', 0],
  ['COUNTA(B1:B5)', 4], ['SUM(B1:B5)', 0], ['AVERAGE(B1:B5)', '#DIV/0!'], ['MIN(B1:B5)', 0], ['MAX(B1:B5)', 0], ['COUNT(A3)', 0], ['COUNTA(A3)', 0],
  ['MIN(A3)', 0], ['AVERAGE(A3)', '#DIV/0!'], ['SUM(A3)', 0], ['MIN(A3,3)', 3], ['MAX(-3,A3)', -3], ['COUNTA(G1:G5)', 1], ['COUNT(G1:G5)', 0],
  ['SUM(E1:E5)', 1295], ['AVERAGE(E1:E5)', 259], ['E1*2', 2400], ['E2+E4', 45], ['SUM(F1:F5)', 0.67], ['F1*A1', 1.2], ['COUNT(E1:F5)', 8],
  ['SUM(A1*2)', 20], ['SUM(A1+A2)', 30], ['MAX(A1-A2,3)', 3], ['SUM(A1*A2,A4*A5)', 235], ['SUM(2*A1)', 20], ['AVERAGE(A1/2,A2)', 12.5],
  ['SUM((A1))', 10], ['SUM((B1))', 0], ['SUM(B1,2)', 2], ['SUM(B1+1)', '#VALUE!'], ['COUNT(B1+1)', 0], ['COUNTA(B1+1)', 1], ['COUNT(1/0)', 0],
  ['COUNT(1/0,2)', 1], ['COUNTA(1/0)', 1], ['COUNT(A3*2)', 1], ['SUM(A1,A2,4)', 34], ['SUM(A1:A2,A4:A5)', 42], ['SUM(A1:A1048576)', 42],
  ['MAX(A1:A1048576)', 20], ['SUM(A1:B200000)', 42], ['COUNT(A1:F5)', 21], ['SUM(B5:A1)', 42], ['SUM(A5:A1)', 42], ['A3', 0], ['A3+1', 1],
  ['B1', 'x'], ['B1+1', '#VALUE!'], ['B2+1', 1], ['G2+1', '#VALUE!'], ['-B1', '#VALUE!'], ['+A1', 10], ['A1/0', '#DIV/0!'], ['A1/A3', '#DIV/0!'],
  ['0/0', '#DIV/0!'], ['I1', '#DIV/0!'], ['I1+1', '#DIV/0!'], ['I2', '#DIV/0!'], ['SUM(I1:I2)', '#DIV/0!'], ['COUNT(I1:I2)', 0], ['COUNTA(I1:I2)', 2],
  ['MAX(I1,3)', '#DIV/0!'], ['I3', '#VALUE!'], ['I3-1', '#VALUE!'], ['SUM(I3,1)', '#VALUE!'], ['I4', 42], ['I5', 84], ['I5/I4', 2], ['C2-C1', 3],
  ['C1+1', 45357], ['C1-1', 45355], ['1-C1', -45355], ['MAX(C1:C5)', 45359], ['MIN(C1:C5)', 45323], ['COUNT(C1:C5)', 4], ['AVERAGE(C1:C2)', 45357.5],
  ['SUM(C1:C2)', 90715], ['C4-C1', 0.5208333333333334], ['C1+D1', 45356.395833333336], ['C1*1', 45356], ['D2-D1', 0.34375], ['D1-D2', -0.34375],
  ['D1+D2', 1.1354166666666667], ['SUM(D1:D3)', 1.1458333333333333], ['SUM(D1:D5)', 2.4517361111111113], ['MAX(D1:D5)', 1.2604166666666667],
  ['AVERAGE(D1:D3)', 0.3819444444444444], ['D1*24', 9.5], ['(D2-D1)*24', 8.25], ['D4*2', 2.5208333333333335], ['0.1+0.2', 0.30000000000000004],
  ['0.1+0.2-0.3', 0], ['SUM(0.1,0.2,-0.3)', 0], ['SUM(H1:H3)', 0], ['H1+H2+H3', 0], ['SUM(0.3,-0.1,-0.1,-0.1)', 0], ['1-0.9-0.1', 0], ['1/7*7-1', 0],
  ['4.35*100', 434.99999999999994], ['J5*100', 434.99999999999994], ['1000000.1-1000000', 0.09999999997671694], ['2/3', 0.6666666666666666],
  ['H4*2', 2e-7], ['H5', 0.00004], ['H5*2', 0.00008], ['J4', 123456789012345], ['J4+1', 123456789012346], ['J4*10', 1234567890123450], ['J1-J2', 10],
  ['-J2', 7], ['--J2', -7], ['2*-J1', -6], ['-(J1+J2)', 4], ['J1--2', 5], ['J1*-J2', 21], ['10-2-3', 5], ['100/10/2', 5], ['2+3*4', 14],
  ['(2+3)*4', 20], ['2*(3+(4-1))/3', 4], ['100000*100000*100000*100000*100000', 1e+25], ['MAX(1,MIN(5,3),SUM(1,1))', 3],
  ['SUM(SUM(A1:A2),MAX(A4:A5))', 37], ['AVERAGE(SUM(A1:A2),10)', 20], ['ZZ1', 0], ['SUM(ZZ1:ZZ9)', 0], ['MIN(ZZ1:ZZ9)', 0], ['SUM($A$1:$A$5)', 42],
  ['$A1*A$2', 200], ['SUM(A1:A$5)', 42], ['MAX(J1:J5)', 123456789012345], ['SUM(J1:J5)', 123456789012345.34], ['SUM(A1:J1)', '#DIV/0!'],
  ['COUNT(A1:J5)', 33], ['A1:A5', '#VALUE!'], ['C1/2', 22678], ['A1- -A2', 30], ['MAX(H1:H5)', 0.2], ['MIN(H1:H5)', -0.3],
];
test('LK-062 LK-063 LK-064 LK-360 LK-361 LK-362 152 formulas give what LibreOffice gives', () => {
  const values = results(LIBREOFFICE.map(([formula]) => formula));
  const different = LIBREOFFICE.flatMap(([formula, expected], i) => near(values[i], expected) ? [] : [{ formula, expected, value: values[i] }]);
  assert.deepEqual(different, []);
});

test('LK-061 every cell is calculated once, also when each depends on the two above', () => {
  const rows = [['1'], ['1'], ...Array.from({ length: 70 }, (_, i) => [`=A${i + 1}+A${i + 2}`])];
  assert.equal(sheet(rows).value(71, 0), 498454011879264);
  // The formulas of the report: each uses the total of all cells above, twice.
  const growing = [['1'], ...Array.from({ length: 199 }, (_, i) => [`=SUM(A1:A${i + 1})/${i + 1}+A${i + 1}/10`])];
  assert.ok(sheet(growing).value(199, 0) > 1);
});

test('LK-061 LK-781 a chain through 50,000 rows works, in both directions and after an edit', () => {
  const size = 50000;
  const down = Array.from({ length: size }, (_, r) => [String(r), r ? `=B${r}+A${r + 1}` : '=A1']);
  const calculator = sheet(down);
  assert.equal(calculator.value(size - 1, 1), size * (size - 1) / 2);
  const edited = down.with(0, ['100', '=A1']);
  calculator.edited(edited, 0, 0);
  assert.equal(calculator.value(size - 1, 1), size * (size - 1) / 2 + 100);
  const up = Array.from({ length: size }, (_, r) => [r < size - 1 ? `=A${r + 2}+1` : '1']);
  assert.equal(sheet(up).value(0, 0), size);
});

test('LK-061 an edit gives the same as calculating the sheet again', () => {
  const texts = ['', '5', 'x', '=A1', '=B2+1', '=SUM(A1:A6)', '=C3/A2', '1,250', '0,5', '007', '=MAX(B1:C6)', '2024-03-05', '=A4*2', ' '];
  let state = 7;
  const random = limit => { state = state * 48271 % 2147483647; return state % limit; };
  let rows = Array.from({ length: 6 }, () => Array.from({ length: 3 }, () => texts[random(texts.length)]));
  const calculator = sheet(rows);
  const all = own => rows.map((row, r) => row.map((_, c) => own.exact(r, c)));
  for (let i = 0; i < 400; i++) {
    all(calculator);
    const r = random(6), c = random(3);
    rows = rows.with(r, rows[r].with(c, texts[random(texts.length)]));
    calculator.edited(rows, r, c);
    assert.deepEqual(all(calculator), all(sheet(rows)), 'after edit ' + i);
  }
});

test('LK-062 results have all their digits, and only what is shown or goes into a text file is rounded', () => {
  const own = sheet([['1', '=A1/30000', '=B1*30000', '=1/3', '=0.1+0.2', '=123456789012345+0.0001', '=2*4.35', '=1/3*1e3']]);
  assert.equal(own.value(0, 1), 1 / 30000);
  assert.equal(own.exact(0, 1), '0.0000333333333333333');
  assert.equal(own.shown(0, 1), '0.0000333333333333333');
  assert.equal(own.shown(0, 2), '1');
  assert.equal(own.exact(0, 3), '0.333333333333333');
  assert.equal(own.shown(0, 4), '0.3');
  assert.equal(own.shown(0, 5), '123456789012345');
  assert.equal(own.shown(0, 6), '8.7');
  assert.equal(own.isFormula(0, 7), false);
});

test('LK-062 a number that has no room is shortened and keeps its size', () => {
  const upTo = length => text => text.length <= length, short = (value, length = 14) => fitNumber(value, upTo(length));
  for (const [value, expected] of [
    [3 / 7e6, '4.285714286e-7'], [-3 / 7e6, '-4.28571429e-7'], [2 / 7, '0.285714285714'], [-1234567 / 7, '-176366.714286'], [1 / 30000, '0.000033333333'], [1 / 7e5, '0.000001428571'],
    [123456789012345, '1.23456789e+14'], [12193263111263.5, '12193263111264'], [99999999999999.96, '1e+14'], [1.5e300 / 7, '2.1428571e+299'], [2e21, '2e+21'], [1000000000000005, '1e+15'], [0, '0'], [1e-7, '1e-7'],
  ]) assert.equal(short(value), expected);
  assert.deepEqual([10, 7, 4, 1].map(length => short(2 / 7e6, length)), ['2.85714e-7', '2.86e-7', '3e-7', '3e-7']);
  assert.equal(short(2 / 7, 99), '0.285714285714286');
  let state = 5;
  const random = () => { state = state * 48271 % 2147483647; return state / 2147483647; };
  for (let i = 0; i < 5000; i++) {
    const value = (random() - .5) * 10 ** Math.round((random() - .5) * 60), text = short(value);
    assert.ok(text.length <= 14 && Math.abs(Number(text) / value - 1) < 1e-5, `${value} is shown as ${text}`);
  }
});

test('LK-063 functions, sums and formulas of formulas use calculated results', () => {
  const own = sheet([['k', '5'], ['k', '=B1*2'], ['m', '=SUM(B1:B2)'], ['', '=AVERAGE(B1:B3)*MAX(B2,B3)']]);
  assert.deepEqual(own.column(1), [5, 10, 15, 150]);
});

test('LK-064 blanks and text are not numbers', () => {
  const cells = [['5'], [''], ['x'], ['15'], [' '], ['-3'], ['true'], ['#N/A']];
  assert.deepEqual(results(['COUNT(A1:A7)', 'COUNTA(A1:A7)', 'AVERAGE(A1:A7)', 'MIN(A2:A4)', 'MAX(A2,A6)', 'SUM(A1:A7)', 'SUM(A1:A8)', 'COUNT(A1:A8)', 'COUNTA(A1:A8)'], cells), [3, 6, 17 / 3, 15, -3, 17, '#N/A', 3, 7]);
  assert.deepEqual(['007', '1,200', '12%', '$5', ' ', 'x', '', 'true', '2024-03-05'].map(text => numberIn(sheet([[text]]).value(0, 0))), [7, 1200, 0.12, 5, null, null, null, null, 45356]);
});

test('LK-360 text that starts with = and is no formula stays as it was typed', () => {
  const texts = ['=== header ===', '=HYPERLINK("http://x","y")', '=> next', '=total', '=', '=A1:B2:C3', '=1 2', '=SUM(A1', '=A1..B2', '=1e5', '=A0', '=1.2.3', '=Sheet2!A1', "='x'!A1", '=A1;B1', '=SUMME(A1:A2)', '=(' + '('.repeat(300000)];
  const own = sheet(texts.map(text => [text]));
  texts.forEach((text, r) => {
    assert.equal(readFormula(text), null, text.slice(0, 40));
    assert.equal(own.shown(r, 0), text);
    assert.equal(own.exact(r, 0), text);
  });
});

test('LK-361 errors are named and passed on, and cells in a circle say so', () => {
  const own = sheet([['0', '=1/A1', '=B1+1', '=SUM(B1:C1)', '=COUNT(B1:D1)', '=F1', '=G1', '=E1+F1', '=H1', '=I1', '=A1+J1', '=x']]);
  assert.deepEqual([...Array(11).keys()].map(c => own.shown(0, c)), ['0', '#DIV/0!', '#DIV/0!', '#DIV/0!', '0', '#CYCLE!', '#CYCLE!', '#CYCLE!', '#CYCLE!', '#CYCLE!', '#CYCLE!']);
  const text = sheet([['abc', '=A1*2', '=SUM(A1:B1)', '=A1']]);
  assert.deepEqual([1, 2, 3].map(c => text.shown(0, c)), ['#VALUE!', '#VALUE!', 'abc']);
  // A circle, the cells that lead to it and a cell with nothing to do with it.
  const mixed = sheet([['=A2'], ['=A3+1'], ['=A1'], ['=SUM(A1:A3)'], ['=1+1'], ['=SUM(A6:A7)'], ['3']]);
  assert.deepEqual(mixed.column(0).map(showValue), ['#CYCLE!', '#CYCLE!', '#CYCLE!', '#CYCLE!', '2', '#CYCLE!', '3']);
});

test('LK-363 ranges reach to the last row and column of a spreadsheet', () => {
  const cells = [['2'], ['3'], ['4']];
  assert.deepEqual(results(['SUM(A1:A1048576)', 'SUM(A2:A200000)', 'MAX(A1:C1048576)', 'COUNT(A1:T3)', 'SUM($A$1:$A$3)', 'SUM(a3:a1)', 'SUM(ZZZ1:ZZZ9)', 'ZZZ1'], cells), [9, 7, 4, 3, 9, 9, 0, 0]);
  const large = Array.from({ length: 300000 }, () => ['1']);
  assert.equal(sheet([['=SUM(B1:B300000)', '1'], ...large.slice(1).map(() => ['', '1'])], 2).value(0, 0), 300000);
  assert.equal(sheet([['=MAX(B1:B300000)', '1'], ...large.slice(1).map((_, i) => ['', String(i)])], 2).value(0, 0), 299998);
});

// [formula, then the formula in LibreOffice after: deleting row 1, row 3, rows 2 and 3, column B, column A, and inserting
// a row in front of row 1 and of row 3 and a column in front of C]. LibreOffice writes B#REF! where this writes #REF!.
const MOVED = [
  ['=B1*C1', '=#REF!*#REF!', '=B1*C1', '=B1*C1', '=#REF!*B1', '=A1*B1', '=B2*C2', '=B1*C1', '=B1*D1'],
  ['=B2+B3', '=B1+B2', '=B2+#REF!', '=#REF!+#REF!', '=#REF!+#REF!', '=A2+A3', '=B3+B4', '=B2+B4', '=B2+B3'],
  ['=SUM(B1:B4)', '=SUM(B1:B3)', '=SUM(B1:B3)', '=SUM(B1:B2)', '=SUM(#REF!)', '=SUM(A1:A4)', '=SUM(B2:B5)', '=SUM(B1:B5)', '=SUM(B1:B4)'],
  ['=SUM(B2:B3)', '=SUM(B1:B2)', '=SUM(B2:B2)', '=SUM(#REF!)', '=SUM(#REF!)', '=SUM(A2:A3)', '=SUM(B3:B4)', '=SUM(B2:B4)', '=SUM(B2:B3)'],
  ['=SUM(B3:B3)', '=SUM(B2:B2)', '=SUM(#REF!)', '=SUM(#REF!)', '=SUM(#REF!)', '=SUM(A3:A3)', '=SUM(B4:B4)', '=SUM(B4:B4)', '=SUM(B3:B3)'],
  ['=SUM(B1:B1048576)', '=SUM(B1:B1048576)', '=SUM(B1:B1048576)', '=SUM(B1:B1048576)', '=SUM(#REF!)', '=SUM(A1:A1048576)', '=SUM(B2:B1048576)', '=SUM(B1:B1048576)', '=SUM(B1:B1048576)'],
  ['=SUM(A1:D1)', '=SUM(#REF!)', '=SUM(A1:D1)', '=SUM(A1:D1)', '=SUM(A1:C1)', '=SUM(A1:C1)', '=SUM(A2:D2)', '=SUM(A1:D1)', '=SUM(A1:E1)'],
  ['=SUM(B2:C3)', '=SUM(B1:C2)', '=SUM(B2:C2)', '=SUM(#REF!)', '=SUM(B2:B3)', '=SUM(A2:B3)', '=SUM(B3:C4)', '=SUM(B2:C4)', '=SUM(B2:D3)'],
  ['=$B$2+B$3+$C4', '=$B$1+B$2+$C3', '=$B$2+#REF!+$C3', '=#REF!+#REF!+$C2', '=#REF!+#REF!+$B4', '=$A$2+A$3+$B4', '=$B$3+B$4+$C5', '=$B$2+B$4+$C5', '=$B$2+B$3+$D4'],
  ['=B9', '=B8', '=B8', '=B7', '=#REF!', '=A9', '=B10', '=B10', '=B9'],
  ['=SUM(C1:C2,B4)', '=SUM(C1:C1,B3)', '=SUM(C1:C2,B3)', '=SUM(C1:C1,B2)', '=SUM(B1:B2,#REF!)', '=SUM(B1:B2,A4)', '=SUM(C2:C3,B5)', '=SUM(C1:C2,B5)', '=SUM(D1:D2,B4)'],
  ['=SUM($B$1:$B$4)*2', '=SUM($B$1:$B$3)*2', '=SUM($B$1:$B$3)*2', '=SUM($B$1:$B$2)*2', '=SUM(#REF!)*2', '=SUM($A$1:$A$4)*2', '=SUM($B$2:$B$5)*2', '=SUM($B$1:$B$5)*2', '=SUM($B$1:$B$4)*2'],
  ['=D5', '=D4', '=D4', '=D3', '=C5', '=C5', '=D6', '=D6', '=E5'],
];
test('LK-067 references follow deleted and inserted rows and columns as in LibreOffice', () => {
  const moves = [{ rows: removing([0]) }, { rows: removing([2]) }, { rows: removing([1, 2]) }, { columns: removing([1]) }, { columns: removing([0]) }, { rows: inserting(0) }, { rows: inserting(2) }, { columns: inserting(2) }];
  for (const [formula, ...expected] of MOVED) assert.deepEqual(moves.map(move => moveReferences(formula, move)), expected, formula);
  assert.equal(moveReferences('=> B3', { rows: removing([0]) }), '=> B3');
  assert.equal(moveReferences('B3', { rows: removing([0]) }), 'B3');
  assert.equal(moveReferences('= sum( b3 , 2 ) ', { rows: removing([0]) }), '= sum( B2 , 2 ) ');
  assert.equal(sheet([['=SUM(#REF!)', '=#REF!+1', '=COUNT(#REF!)']]).column(1)[0].text, '#REF!');
});

test('LK-067 sorted rows take their formulas along', () => {
  // As LibreOffice does with "Update references when sorting range of cells": row 2 goes to the top, row 1 to the end.
  const order = [1, 2, 0], cases = [
    ['=B1*C1', '=B3*C3'], ['=SUM(B2:C2)', '=SUM(B1:C1)'], ['=B1/SUM(B$1:B$3)', '=B3/SUM(B$1:B$3)'], ['=B9', '=B9'], ['=$B$3', '=$B$2'], ['=SUM(B1:B2)', '=SUM(B1:B2)'],
  ];
  for (const [formula, expected] of cases) assert.equal(moveReferences(formula, { rows: reordering(order) }), expected);
});

test('columns are named as in a spreadsheet', () => {
  for (const [index, name] of [[0, 'A'], [25, 'Z'], [26, 'AA'], [51, 'AZ'], [52, 'BA'], [701, 'ZZ'], [702, 'AAA'], [16383, 'XFD']]) {
    assert.equal(columnName(index), name);
    assert.equal(columnIndex(name), index);
  }
});

test('LK-060 a history step can say its own size, and is then not walked through', () => {
  let table = { historyBytes: 400, list: [] };
  Object.defineProperty(table, 'cells', { enumerable: true, get() { throw new Error('The table was walked through.'); } });
  const history = createHistory({ capture: () => ({ table }), restore: state => { table = state.table; }, same: () => false, maxBytes: 1000 });
  history.reset();
  for (let i = 0; i < 5; i++) { table = { historyBytes: 400, list: [i] }; history.commit('step'); }
  // Two steps of 400 fit into 1000 besides the current one.
  assert.deepEqual([history.undo(), history.undo(), history.undo()], [true, true, false]);
  assert.deepEqual(table.list, [2]);
});

test('LK-380 undo keys can be limited to some text fields', () => {
  const inFields = control => control.id === 'grid';
  for (const entry of undoKeys(() => {}, () => {}, { inFields })) assert.deepEqual([entry.fields, Boolean(entry.typing)], [inFields, true]);
  for (const entry of undoKeys(() => {}, () => {}, { inFields: true })) assert.deepEqual(['fields' in entry, Boolean(entry.typing)], [false, true]);
});
