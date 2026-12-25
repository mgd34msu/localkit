import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { TextReader, TextWriter, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { excelFormula, readTableText, readWorkbook, sheetNames, typedRows, workbookKind, writeWorkbook } from '../../src/shared/sheets.js';
import { stringifyJSON } from '../../src/shared/numbers.js';
import { uniqueNames } from '../../src/shared/file-names.js';
import { tools } from '../../src/tools/data.js';

process.env.TZ = 'America/Chicago';
const run = (id, values) => {
  const defaults = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value]));
  return tools[id].run({ ...defaults, ...values });
};
const workbook = async (build) => {
  const book = new ExcelJS.Workbook();
  await build(book);
  return new Uint8Array(await book.xlsx.writeBuffer());
};
const rowsOf = async (bytes) => (await readWorkbook(bytes)).sheets.map((sheet) => sheet.rows);
const utc = (...parts) => new Date(Date.UTC(...parts));
// Replaces or adds files inside a workbook.
async function patched(bytes, change) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes)), files = new Map();
  for (const entry of await reader.getEntries()) if (!entry.directory) files.set(entry.filename, await entry.getData(new TextWriter()));
  change(files);
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [name, text] of files) await writer.add(name, new TextReader(text));
  return writer.close();
}
const fileOf = (name, bytes) => new File([bytes], name);

test('LK-073 cells arrive as Excel shows them: rich text, links, errors, dates, times and formula results', async () => {
  const bytes = await workbook((book) => {
    const sheet = book.addWorksheet('All');
    const put = (address, value, numFmt) => { sheet.getCell(address).value = value; if (numFmt) sheet.getCell(address).numFmt = numFmt; };
    put('A1', { richText: [{ text: 'Paid', font: { bold: true } }, { text: ' in full' }] });
    put('B1', { error: '#N/A' });
    put('C1', { formula: '1/0', result: { error: '#DIV/0!' } });
    put('D1', { text: { richText: [{ text: 'rich ' }, { text: 'site', font: { bold: true } }] }, hyperlink: 'https://example.com/' });
    put('E1', { text: 'plain site', hyperlink: 'https://example.com/' });
    put('A2', utc(2023, 5, 1), 'yyyy-mm-dd');
    put('B2', { formula: 'A2+1', result: utc(2023, 5, 2) }, 'yyyy-mm-dd');
    put('C2', utc(1899, 11, 30, 9, 30), 'h:mm');
    put('D2', utc(2024, 2, 5, 23, 59, 59), 'dd/mm/yyyy hh:mm:ss');
    put('E2', utc(2024, 2, 5), '[$-F800]dddd, mmmm dd, yyyy');
    put('A3', 1.25, '[h]:mm');
    put('B3', { formula: 'A9', result: 0 });
    put('C3', { formula: '1=2', result: false });
    put('D3', 1.5, '0.0\\m');
    put('E3', '00501');
    put('A4', utc(1899, 11, 30, 18), 'h:mm:ss AM/PM');
    put('B4', 0.125, '0.0%');
    put('C4', true);
    put('D4', 'x_x000D_\ny');
    put('E4', utc(2024, 2, 5, 9, 30), 'yyyy-mm-dd');
    // The M of AM/PM is no month, also where nothing stands before it.
    ['h:mmAM/PM', '[$-409]h:mm\\ AM/PM;@', 'h:mm:ssa/p', 'hAM/PM', 'm/d/yyyy h:mmAM/PM'].forEach((format, i) => put('ABCDE'[i] + 5, 0, format));
  });
  assert.deepEqual(await rowsOf(bytes), [[
    ['Paid in full', '#N/A', '#DIV/0!', 'rich site', 'plain site'],
    ['2023-06-01', '2023-06-02', '09:30', '2024-03-05 23:59:59', '2024-03-05'],
    ['30:00', 0, false, 1.5, '00501'],
    ['18:00:00', 0.125, true, 'x\ny', '2024-03-05 09:30'],
    ['00:00', '00:00', '00:00:00', '00:00', '1899-12-30 00:00'],
  ]]);
});
test('LK-073 texts and errors from formulas with a date format, ISO dates and formulas without a result', async () => {
  const plain = await workbook((book) => {
    const sheet = book.addWorksheet('All');
    sheet.getCell('A1').value = utc(2023, 5, 1);
    sheet.getCell('A1').numFmt = 'yyyy-mm-dd';
  });
  const bytes = await patched(plain, (files) => {
    const name = 'xl/worksheets/sheet1.xml';
    files.set(name, files.get(name).replace(/<sheetData>.*<\/sheetData>/s, `<sheetData><row r="1">
      <c r="A1" s="1" t="str"><f>IF(1,"n/a",1)</f><v>n/a</v></c><c r="B1" s="1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="C1" s="1" t="b"><f>1=1</f><v>1</v></c><c r="D1" s="1"><f>A1</f><v>45078</v></c></row><row r="2">
      <c r="A2" t="d"><v>2024-01-15T00:00:00.000Z</v></c><c r="B2" s="1" t="d"><v>2024-01-15T09:30:00</v></c><c r="C2" t="inlineStr"><is><t>inline</t></is></c><c r="D2"><f>1+1</f></c></row></sheetData><drawing r:id="rId7"/>`));
    // A chart, which exceljs cannot read.
    files.set('xl/worksheets/_rels/sheet1.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>');
  });
  const { sheets, uncomputed } = await readWorkbook(bytes);
  assert.deepEqual(sheets[0].rows, [['n/a', '#DIV/0!', true, '2023-06-01'], ['2024-01-15', '2024-01-15 09:30', 'inline', '']]);
  assert.equal(uncomputed, 1);
});
test('LK-073 formulas with an empty result element count as saved without a result, empty texts do not', async () => {
  const plain = await workbook((book) => { book.addWorksheet('All'); });
  const read = async (cells) => {
    const bytes = await patched(plain, (files) => {
      const name = 'xl/worksheets/sheet1.xml';
      files.set(name, files.get(name).replace(/<sheetData\s*\/>|<sheetData>.*<\/sheetData>/s, `<sheetData><row r="1"><c r="A1"><v>5</v></c>${cells}<c r="Z1"><v>1</v></c></row></sheetData>`));
    });
    const { sheets, uncomputed } = await readWorkbook(bytes);
    assert.equal(sheets[0].rows[0].length, 26);
    return [uncomputed, sheets[0].rows[0][1]];
  };
  for (const value of ['', '<v></v>', '<v/>', '<v />', ' <v> </v> ']) assert.deepEqual(await read(`<c r="B1"><f>A1*2</f>${value}</c>`), [1, ''], value);
  assert.deepEqual(await read('<c r="B1" t="e"><f t="shared" si="0"/><v/></c><c r="C1"><f>A1</f><v></v></c>'), [2, '']);
  assert.deepEqual(await read('<c r="B1" t="str"><f>""</f><v></v></c>'), [0, '']);
  assert.deepEqual(await read('<c r="B1"><f>A1*2</f><v>10</v></c><c r="C1"><v></v></c>'), [0, 10]);
});
test('LK-073 workbooks open whose files are stored with a leading slash, a path outside the folder, twice or behind other data', async () => {
  const plain = await workbook((book) => { book.addWorksheet('S').addRows([['a', 'b'], [1, 2]]); });
  // cleanSheet() rewrites the second workbook, because a formula with a date format has a text as its result.
  const date = await workbook((book) => {
    const sheet = book.addWorksheet('S');
    sheet.addRows([['a', 'b'], [1, { formula: 'IF(1,"n/a",1)', result: 'n/a' }]]);
    sheet.getCell('B2').numFmt = 'yyyy-mm-dd';
  });
  const slashed = (files, slash = '/') => { for (const [name, text] of [...files]) { files.delete(name); files.set(slash + name, text); } };
  const sheetName = 'xl/worksheets/sheet1.xml';
  // Two entries with the same name: a name of the same length is written and then replaced in the bytes.
  const twice = async (bytes) => {
    const zip = Buffer.from(await patched(bytes, (files) => {
      const xml = files.get(sheetName);
      files.set(sheetName, xml.replace('<v>1</v>', '<v>7</v>'));
      files.set('xl/worksheets/sheet_.xml', xml);
    }));
    for (let at = zip.indexOf('sheet_.xml'); at >= 0; at = zip.indexOf('sheet_.xml', at)) zip.write('sheet1.xml', at);
    return zip;
  };
  for (const [bytes, cell] of [[plain, 2], [date, 'n/a']]) {
    const rows = [[['a', 'b'], [1, cell]]];
    const files = {
      'leading slash': await patched(bytes, slashed),
      'two leading slashes': await patched(bytes, (list) => slashed(list, '//')),
      'path outside the folder': await patched(bytes, (list) => list.set('../note.txt', 'x')),
      'same name twice': await twice(bytes),
      'other data before it': Buffer.concat([Buffer.from('\r\n'), bytes]),
      'much other data after it': Buffer.concat([bytes, Buffer.alloc(100000)]),
    };
    for (const [name, source] of Object.entries(files)) assert.deepEqual(await rowsOf(source), rows, `${name}, ${cell}`);
    const { table, files: [csv] } = await run('spreadsheet-studio', { files: [fileOf('slash.xlsx', files['leading slash'])] });
    assert.deepEqual([table.rows, await csv.blob.text()], [[['1', String(cell)]], `a,b\n1,${cell}\n`]);
  }
});
test('LK-073 workbooks that count from 1904', async () => {
  const bytes = await workbook((book) => {
    book.properties.date1904 = true;
    const sheet = book.addWorksheet('Mac');
    sheet.getCell('A1').value = utc(2024, 1, 29);
    sheet.getCell('A1').numFmt = 'yyyy-mm-dd';
    sheet.getCell('B1').value = 0.75;
    sheet.getCell('B1').numFmt = 'hh:mm';
  });
  assert.deepEqual(await rowsOf(bytes), [[['2024-02-29', '18:00']]]);
});
const plan = () => workbook((book) => {
  const sheet = book.addWorksheet('Plan');
  sheet.getCell('A2').value = 'Quarter plan';
  sheet.mergeCells('A2:C2');
  sheet.getCell('A3').value = 'Task'; sheet.getCell('B3').value = 'Start'; sheet.getCell('C3').value = 'Hours';
  sheet.getCell('A5').value = 'Lunch, "long"'; sheet.getCell('B5').value = 0.5; sheet.getCell('B5').numFmt = 'h:mm'; sheet.getCell('C5').value = 100;
  sheet.mergeCells('C5:C6');
  sheet.getCell('A6').value = 'Call';
  sheet.getCell('F9').font = { bold: true };
  for (const name of ['売上', '在庫', 'Budget 2025', 'Budget+2025', 'budget 2025.csv']) book.addWorksheet(name).getCell('A1').value = name;
});
test('LK-375 LK-510 merged values appear once, empty rows stay and times are times', async () => {
  assert.deepEqual((await rowsOf(await plan()))[0], [
    ['', '', ''], ['Quarter plan', '', ''], ['Task', 'Start', 'Hours'], ['', '', ''], ['Lunch, "long"', '12:00', 100], ['Call', '', ''],
  ]);
  const { stats, table, files } = await run('spreadsheet-studio', { files: [fileOf('plan.xlsx', await plan())] });
  assert.equal(await files[0].blob.text(), ',,\nQuarter plan,,\nTask,Start,Hours\n,,\n"Lunch, ""long""",12:00,100\nCall,,\n');
  assert.equal(stats.Rows, 6);
  assert.deepEqual(table.headers, ['Quarter plan', '', '']);
});
test('LK-461 every sheet gets its own file name in its own script', async () => {
  const { files } = await run('spreadsheet-studio', { files: [fileOf('plan.xlsx', await plan())], mode: 'CSV for every sheet' });
  assert.deepEqual(files.map((file) => file.name), ['Plan.csv', '売上.csv', '在庫.csv', 'Budget 2025.csv', 'Budget+2025.csv', 'budget 2025.csv.csv']);
  assert.deepEqual(uniqueNames(['a.csv', 'A.csv', 'a.csv', 'a-2.csv', 'x', 'x', '.env', '.env'], { ignoreCase: true }), ['a.csv', 'A-3.csv', 'a-4.csv', 'a-2.csv', 'x', 'x-2', '.env', '.env-2']);
});
test('LK-509 a sheet name is found in any case, and an unknown one is an error', async () => {
  const files = [fileOf('plan.xlsx', await plan())];
  assert.equal((await run('spreadsheet-studio', { files, sheet: 'budget 2025' })).stats['Selected sheet'], 'Budget 2025');
  assert.equal((await run('spreadsheet-studio', { files, sheet: ' ' })).stats['Selected sheet'], 'Plan');
  await assert.rejects(run('spreadsheet-studio', { files, sheet: 'Budgets 2025' }), /no sheet named "Budgets 2025".*Plan, 売上, 在庫, Budget 2025/);
});
test('LK-377 old, locked and damaged workbooks are named', async () => {
  const old = new Uint8Array(600);
  old.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert.equal(workbookKind(old), 'xls');
  await assert.rejects(readWorkbook(old), /old Excel format/);
  old.set(new Uint8Array(new Uint16Array([...'EncryptedPackage'].map((char) => char.charCodeAt(0))).buffer), 200);
  assert.equal(workbookKind(old), 'locked');
  await assert.rejects(readWorkbook(old), /password/);
  await assert.rejects(readWorkbook(new TextEncoder().encode('a,b\n1,2')), /could not be read as an Excel workbook/);
  await assert.rejects(readWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 0])), /could not be read as an Excel workbook/);
});
test('LK-372 sheet names that Excel accepts', () => {
  const names = sheetNames(['sales [2024]', 'Q1/Q2', 'what?', 'a:b\\c*', '', "'quoted'", 'History', 'Quarterly revenue report for region North', 'Quarterly revenue report for region South', 'Data', 'DATA', 'x'.repeat(30) + '😀']);
  assert.deepEqual(names, ['sales (2024)', 'Q1-Q2', 'what-', 'a-b-c-', 'Sheet', 'quoted', 'History_', 'Quarterly revenue report for re', 'Quarterly revenue report fo (2)', 'Data', 'DATA (2)', 'x'.repeat(30)]);
  const book = new ExcelJS.Workbook();
  for (const name of names) assert.equal(book.addWorksheet(name).name, name);
});
test('LK-072 numbers, dates and formulas are written as such, codes and unclear values as text', async () => {
  const cells = [
    ['120', 120], ['2.50', 2.5, '0.00'], ['-3', -3], ['+5', 5, '+0;-0;0'], ['1,200.50', 1200.5, '#,##0.00'], ['$50', 50, '"$"0'], ['(1,000)', -1000, '#,##0;(#,##0)'],
    ['7.5%', 0.075, '0.0%'], ['20 €', 20, '0" €"'], ['true', true], ['#N/A', { error: '#N/A' }], ['', null],
    ['00501', '00501'], ['12E4', '12E4'], ['1234567890123456789', '1234567890123456789'], ['+15551234567', '+15551234567'], ['2024-02-30', '2024-02-30'], ['1850-01-01', '1850-01-01'], ['=1+', '=1+'], ['a_x0041_', 'a_x0041_'],
    ['2024-01-15', utc(2024, 0, 15), 'yyyy-mm-dd'], ['2024-01-15 09:30', utc(2024, 0, 15, 9, 30), 'yyyy-mm-dd hh:mm'], ['09:30', 9.5 / 24, 'hh:mm'], ['30:15', 30.25 / 24, '[h]:mm'],
  ];
  const bytes = await writeWorkbook([{ name: 'a/b', headers: cells.map((_, i) => String(2000 + i)), rows: [cells.map(([text]) => text)] }, { name: 'A-B', headers: ['x', 'y'], rows: [['0,5', { formula: 'B2*2', result: '4' }], ['1,250', { formula: '1/0', result: '#DIV/0!' }]] }]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const [first, second] = book.worksheets;
  cells.forEach(([text, value, format], i) => {
    const cell = first.getRow(2).getCell(i + 1);
    assert.deepEqual(cell.value, format && typeof value === 'number' && cell.value instanceof Date ? cell.value : value, text);
    if (format) assert.equal(cell.numFmt, format, text);
    if (cell.value instanceof Date && typeof value === 'number') assert.equal(cell.value.getTime(), Date.UTC(1899, 11, 30) + Math.round(value * 86400000), text);
  });
  assert.equal(first.getCell('A1').value, '2000');
  assert.deepEqual([second.name, second.getCell('A2').value, second.getCell('A3').value], ['A-B (2)', '0,5', '1,250']);
  assert.deepEqual([second.getCell('B2').value, second.getCell('B3').value], [{ formula: 'B2*2', result: 4 }, { formula: '1/0', result: { error: '#DIV/0!' } }]);
  // What was written reads back as the same text.
  assert.deepEqual((await readWorkbook(bytes)).sheets[0].rows[1].map(String).slice(12), cells.map(([text]) => text).slice(12));
});
test('LK-072 long numbers keep all digits, and codes with a colon stay text', async () => {
  const cells = [
    ['4111111111111111', '4111111111111111'], ['-4111111111111111', '-4111111111111111'], ['1,234,567,890,123,456', '1,234,567,890,123,456'], ['$1234567890123456', '$1234567890123456'], ['1234567890123456.5', '1234567890123456.5'],
    ['123456789012345', 123456789012345, '0'], ['4006381333931', 4006381333931, '0'], ['-400638133393', -400638133393, '0'], ['1,234,567,890,123', 1234567890123, '#,##0'],
    ['12345678901', 12345678901], ['1234567890.12', 1234567890.12, '0.00'], ['0.000012', 0.000012, '0.000000'], ['0.123456789', 0.123456789], ['0.30000000000000004', 0.30000000000000004], ['1e-7', 1e-7],
    ['007:30', '007:30'], ['0012:30', '0012:30'], ['0930:15', '0930:15'], ['000:00:10', '000:00:10'], ['100:30', 100.5 / 24, '[h]:mm'], ['1000:15:30', (1000 * 3600 + 930) / 86400, '[h]:mm:ss'],
  ];
  const bytes = await writeWorkbook([{ name: 'S', headers: cells.map((_, i) => 'c' + i), rows: [cells.map(([text]) => text), [{ formula: 'A9*1000', result: 12345678901234567000 }, { formula: 'G2+1', result: 4006381333932 }, { formula: 'A9', result: '00501' }]] }]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const [sheet] = book.worksheets;
  cells.forEach(([text, value, format], i) => {
    const cell = sheet.getRow(2).getCell(i + 1);
    if (cell.value instanceof Date) assert.equal(cell.value.getTime(), Date.UTC(1899, 11, 30) + Math.round(value * 86400000), text);
    else assert.equal(cell.value, value, text);
    assert.equal(cell.numFmt, format, text);
  });
  assert.deepEqual([sheet.getCell('A3').result, sheet.getCell('B3').result, sheet.getCell('B3').numFmt, sheet.getCell('C3').result], [12345678901234567000, 4006381333932, '0', '00501']);
  assert.deepEqual((await readWorkbook(bytes)).sheets[0].rows[1].slice(-6), cells.slice(-6).map(([text]) => text));
});
test('LK-377 table files are read in their encoding, also with a few zero bytes, and other files are refused', () => {
  const read = (...source) => readTableText(Buffer.from(...source));
  const table = 'Name\tCity\r\nZoë\tKöln\r\n';
  for (const mark of ['\ufeff', '']) {
    assert.deepEqual(read(mark + table, 'utf16le'), { text: table, note: '' });
    assert.deepEqual(readTableText(Buffer.from(mark + table, 'utf16le').swap16()), { text: table, note: '' });
    assert.deepEqual(read(mark + table), { text: table, note: '' });
  }
  assert.equal(readTableText(new TextEncoder().encode('a,b').buffer).text, 'a,b');
  assert.equal(read(table, 'latin1').text, table);
  assert.match(read(table, 'latin1').note, /not valid UTF-8.*Windows-1252/);
  for (const text of ['id,note\n1,\0\n2,ok\n', 'a,b,c\n1,\0,\0\n2,\0,\0\n', 'a\x01b\x01c\n', '']) assert.equal(read(text).text, text, JSON.stringify(text));
  // Shift JIS is not recognised, but the rest of such a table can be used.
  assert.match(readTableText(Buffer.from([0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 10])).text, /,1\n$/);
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const bitmap = Buffer.concat([Buffer.from('BM\x8a\x80\x04\0\0\0\0\0\x8a\0\0\0|\0\0\0\x80\x01\0\0', 'latin1'), Buffer.alloc(5000, 0xe0)]);
  for (const bytes of [Buffer.from(picture, 'base64'), bitmap, Buffer.alloc(500), Buffer.from([1, 0, 2, 0, 65, 0])]) assert.throws(() => readTableText(bytes), /does not hold text/);
});
test('LK-072 limits of Excel are reported', async () => {
  await assert.rejects(writeWorkbook([{ name: 'S', headers: ['a'], rows: [['x'.repeat(32768)]] }]), /Row 2 of sheet "S" has a cell with 32,768 characters/);
});
test('LK-072 formulas move down by the header row', () => {
  for (const [from, to] of [
    ['=SUM(B1:B2)', 'SUM(B2:B3)'], ['=avg( a1 , 3 , b1:c9 ) * -2', 'AVERAGE(A2,3,B2:C10)*-2'], ['=(A1+AB10)/.5', '(A2+AB11)/.5'], ['=MAX((A1),SUM(A1:A2))', 'MAX((A2),SUM(A2:A3))'],
    ['=A1:A3', null], ['=SUM(A1:A3+1)', null], ['=A0*2', null], ['=SQRT(4)', null], ['=1+x', null], ['=', null], ['text', null], ["=A1&'Other'!B2", null], ['=ABCD1', null],
    // An Excel sheet ends at XFD1048576.
    ['=XFD1', 'XFD2'], ['=xfe1', null], ['=ZZZ1', null], ['=ZZ9', 'ZZ10'], ['=SUM(A1:ZZZ2)', null], ['=SUM(A1:A1048575)', 'SUM(A2:A1048576)'], ['=SUM(A1:A1048576)', 'SUM(A2:A1048576)'], ['=SUM(A1:A1048577)', null], ['=A1048576', null],
    ['=SUM($a$1:$A3)*b$2', 'SUM($A$2:$A4)*B$3'], ['=$XFE1', null], ['=SUM(#REF!)+1', 'SUM(#REF!)+1'],
  ]) assert.equal(excelFormula(from), to, from);
});
test('LK-072 typed values for JSON', () => {
  assert.equal(JSON.stringify(typedRows([['1', 'true', '', '2.50', 'a', '00501', '12E4'], ['', 'false', '', '', '', '7', '1e-7']])), '[[1,true,null,2.5,"a","00501","12E4"],[null,false,null,null,"",7,1e-7]]');
  // JSON has no .5, +5 or 5. and the digits that a Number would lose stay.
  for (const [cell, json] of [
    ['.33333333333333333333', '0.33333333333333333333'], ['-.33333333333333333333', '-0.33333333333333333333'], ['+0.12345678901234567890', '0.12345678901234567890'], ['+.5', '0.5'], ['.5', '0.5'], ['5.', '5'],
    ['1.23456789012345678901', '1.23456789012345678901'], ['12345678901234567890.e5', '12345678901234567890e5'], ['.12345678901234567890e-7', '0.12345678901234567890e-7'],
  ]) assert.equal(JSON.parse(stringifyJSON(typedRows([[cell]])))?.length && stringifyJSON(typedRows([[cell]])), `[[${json}]]`, cell);
});

const square = (size, x = 10) => [[x, 10], [x + size, 10], [x + size, 10 + size], [x, 10 + size], [x, 10]];
const simplify = async (geometry, tolerance = 0.001) => JSON.parse((await run('geojson-studio', { mode: 'Simplify', input: JSON.stringify(geometry), tolerance })).text);
test('LK-153 rings keep at least four positions, are closed once and never collapse', async () => {
  const small = square(0.0005), large = square(1);
  assert.deepEqual((await simplify({ type: 'Polygon', coordinates: [small] })).coordinates, [small]);
  assert.deepEqual((await simplify({ type: 'MultiPolygon', coordinates: [[small], [large, square(0.1, 10.2)]] })).coordinates, [[small], [large, square(0.1, 10.2)]]);
  const detailed = [[0, 0], [0.5, 0], [1, 0], [1, 0.0001], [1, 1], [0, 1], [0, 0]];
  for (const [type, wrap, open] of [['Polygon', (ring) => [ring], (value) => value[0]], ['MultiPolygon', (ring) => [[ring]], (value) => value[0][0]]]) {
    assert.deepEqual(open((await simplify({ type, coordinates: wrap(detailed) })).coordinates), [[0, 0], [0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0]], type);
    assert.deepEqual(open((await simplify({ type, coordinates: wrap(large.slice(0, -1)) })).coordinates), large, type + ' that was not closed');
  }
  // What is left of this ring would lie on one line.
  const flat = [[0, 0], [1, 0], [2, 0], [2, 0.5], [0, 0]];
  assert.deepEqual((await simplify({ type: 'Polygon', coordinates: [flat] }, 0.9)).coordinates, [flat]);
  assert.deepEqual((await simplify({ type: 'LineString', coordinates: small })).coordinates, small);
  assert.deepEqual((await simplify({ type: 'LineString', coordinates: [[0, 0], [0.0001, 0], [1, 1]] })).coordinates, [[0, 0], [1, 1]]);
});
test('LK-513 geometry collections are simplified and listed as CSV', async () => {
  const collection = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }, { type: 'GeometryCollection', geometries: [{ type: 'LineString', coordinates: [[0, 0], [0.0001, 0], [3, 3]] }] }] };
  assert.deepEqual((await simplify(collection)).geometries[1].geometries[0].coordinates, [[0, 0], [3, 3]]);
  const input = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'G' }, geometry: collection }] });
  const { files } = await run('geojson-studio', { mode: 'Points to CSV', input });
  assert.equal(await files[0].blob.text(), 'name,latitude,longitude,note\nG,2,1,\nG,0,0,3 coordinates\n');
});
