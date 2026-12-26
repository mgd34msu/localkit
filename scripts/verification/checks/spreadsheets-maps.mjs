import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const file = (name, contents) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents) });
const utc = (...parts) => new Date(Date.UTC(...parts));
const checks = [];
const check = (tool, name, test, options = {}) => checks.push({ tool, name, run: async ({ open }) => test(await open({ plainHttp: true, ...options })) });

const book = async (build) => {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
};
// Data Studio
const status = (page) => page.locator('#tool-widget [role=status]:not(.dialog-status)').textContent();
async function openData(page, source) {
  await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = 'waiting'; });
  await page.locator('[data-open]').setInputFiles(source);
  await page.waitForFunction(() => !/^(?:waiting|Opening .*)$/.test(document.querySelector('#tool-widget [role=status]').textContent));
  return status(page);
}
const grid = (page) => page.evaluate(() => [
  [...document.querySelectorAll('[data-header]')].map((node) => node.value),
  ...[...document.querySelectorAll('[data-grid-body] tr')].map((row) => [...row.querySelectorAll('input')].map((node) => node.value)),
]);
async function exportData(page, kind) {
  await page.evaluate((kind) => {
    document.querySelector('[data-export-links]').textContent = '';
    document.querySelector(`[data-export="${kind}"]`).click();
  }, kind);
  await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent));
  assert.match(await status(page), /^Export ready/);
  return Buffer.from(await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('[data-export-links] a').href)).arrayBuffer())]));
}
async function exportedSheets(page) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await exportData(page, 'xlsx'));
  return workbook.worksheets;
}
const values = (sheet) => sheet.getSheetValues().slice(1).map((row) => Array.from(row).slice(1));
const newSheet = async (page, name, template) => {
  await page.click('[data-sheet-add]');
  await page.click(`[data-template-preset="${template}"]`);
  await page.locator('[data-create-name]').fill(name);
  await page.click('[data-create-go]');
};

check('data-suite', 'LK-072 the Excel export holds numbers and formulas, also on sheets that are not selected', async (session) => {
  const page = await session.openTool('data-suite');
  await openData(page, file('num.csv', 'a,b\n12,=A1*2\n0.5,=SUM(A1:A2)\n00501,\n'));
  await newSheet(page, 'Sales', 'sales');
  const [first, second] = await exportedSheets(page);
  assert.deepEqual(values(first), [['a', 'b'], [12, { formula: 'A2*2', result: 24 }], [0.5, { formula: 'SUM(A2:A3)', result: 12.5 }], ['00501']]);
  assert.deepEqual(values(second)[1], ['Jan', 'Widget', 120, 2400]);
});
check('data-suite', 'LK-072 the JSON export keeps numbers, true, false and null', async (session) => {
  const page = await session.openTool('data-suite');
  const source = [{ id: 1, ok: true, n: null, code: '00501' }, { id: 2.5, ok: false, n: null, code: 'x' }];
  await openData(page, file('a.json', JSON.stringify(source)));
  assert.deepEqual(JSON.parse(await exportData(page, 'json')), source);
});
check('data-suite', 'LK-072 the JSON export is valid with decimals such as .333, and formulas beyond an Excel sheet become values', async (session) => {
  const page = await session.openTool('data-suite');
  await openData(page, file('ratio.csv', 'id,ratio\n1,.33333333333333333333\n2,.5\n3,=ZZZ1+7\n'));
  const json = String(await exportData(page, 'json'));
  assert.deepEqual(JSON.parse(json).map((record) => record.ratio), [1 / 3, 0.5, 7]);
  assert.ok(json.includes('0.33333333333333333333'), json);
  assert.deepEqual(values((await exportedSheets(page))[0])[3], [3, 7]);
});
check('data-suite', 'LK-072 the Excel export keeps text that starts with =, codes with a colon and long numbers', async (session) => {
  const page = await session.openTool('data-suite');
  const expected = [['a', 'b'], ['=> see note', '=== x ==='], ['=HYPERLINK(A1)', '=1+'], ['4111111111111111', '007:30'], [4006381333931, { formula: 'A5+1', result: 4006381333932 }]];
  await openData(page, file('t.csv', 'a,b\n=> see note,=== x ===\n=HYPERLINK(A1),=1+\n4111111111111111,007:30\n4006381333931,=A4+1\n'));
  const [selected] = await exportedSheets(page);
  assert.deepEqual(values(selected), expected);
  assert.equal(selected.getCell('A5').numFmt, '0');
  await newSheet(page, 'Sales', 'sales');
  assert.deepEqual(values((await exportedSheets(page))[0]), expected);
});
check('data-suite', 'LK-073 LK-374 LK-375 an Excel file opens with every cell as shown, blank headers and merged values once', async (session) => {
  const page = await session.openTool('data-suite');
  const source = await book((workbook) => {
    const sheet = workbook.addWorksheet('City list');
    sheet.addRow(['City', null, 'Pop', 'Day']);
    sheet.addRow([{ richText: [{ font: { bold: true }, text: 'Big' }, { text: ' deal' }] }, { error: '#N/A' }, 10, utc(2023, 5, 1)]);
    sheet.addRow([{ hyperlink: 'https://example.com/', text: { richText: [{ text: 'rich site' }] } }, { formula: '1/0', result: { error: '#DIV/0!' } }, null, { formula: 'D2+1', result: utc(2023, 5, 2) }]);
    sheet.getColumn(4).numFmt = 'yyyy-mm-dd';
    sheet.mergeCells('C2:C3');
  });
  assert.match(await openData(page, file('city.xlsx', source)), /^Loaded city\.xlsx — 1 sheet\.$/);
  assert.deepEqual(await grid(page), [['City', '', 'Pop', 'Day'], ['Big deal', '#N/A', '10', '2023-06-01'], ['rich site', '#DIV/0!', '', '2023-06-02']]);
  assert.match(String(await exportData(page, 'csv')), /^City,,Pop,Day\n/);
}, { context: { timezoneId: 'America/Chicago' } });
const smallBook = async () => file('a.xlsx', await book((workbook) => { workbook.addWorksheet('S').addRows([['a', 'b'], [1, 'x']]); }));
// Each part in a profile of its own, because WebKit does not ask again for one that it has.
for (const part of ['exceljs', 'zip.js']) check('data-suite', `LK-073 a part that cannot be loaded is not called a fault in the workbook: ${part}`, async (session) => {
  const source = await smallBook(), page = await session.openTool('data-suite'), context = page.context();
  let asked = 0;
  const blocked = (url) => url.pathname.startsWith('/assets/' + part);
  await context.route(blocked, (route) => { asked++; return route.abort(); });
  assert.match(await openData(page, source), /This part of LocalKit could not be loaded\. Check that the LocalKit server is running/);
  assert.ok(asked);
  await context.unroute(blocked);
  assert.match(await openData(page, source), /^Loaded a\.xlsx — 1 sheet\./);
});
check('data-suite', 'LK-073 after an export a workbook opens without a connection', async (session) => {
  const source = await smallBook(), context = (await session.openTool('data-suite')).context();
  await openData(session.page, file('mine.csv', 'k,v\na,1\n'));
  await exportData(session.page, 'xlsx');
  await context.setOffline(true);
  assert.equal(await openData(session.page, source), 'Loaded a.xlsx — 1 sheet. Added as a new sheet.');
  assert.deepEqual(await grid(session.page), [['a', 'b'], ['1', 'x']]);
});
check('data-suite', 'LK-374 a workbook that version 1.1.0 stored with a missing header opens with a blank one', async (session) => {
  const page = await session.openTool('word-counter');
  await page.evaluate(() => {
    localStorage.setItem('localkit:autosave-data', JSON.stringify({ sheets: [{ name: 'Old', headers: ['City', null], rows: [['Rome', '3']] }], activeSheet: 0 }));
  });
  await session.openTool('data-suite');
  assert.equal(await status(page), 'Restored your autosaved spreadsheet.');
  assert.equal(String(await exportData(page, 'csv')), 'City,\nRome,3');
});
check('data-suite', 'LK-372 any file name and sheet name can be exported to Excel, and a failure says why', async (session) => {
  const page = await session.openTool('data-suite');
  await openData(page, file('sales [2024].csv', 'a\n1\n'));
  await newSheet(page, 'Q1/Q2: what?', 'blank');
  await newSheet(page, 'Quarterly revenue report for region North', 'blank');
  await newSheet(page, 'Quarterly revenue report for region South', 'blank');
  const names = (await exportedSheets(page)).map((sheet) => sheet.name);
  assert.equal(names[0], 'sales (2024)');
  assert.equal(new Set(names).size, 4);
  await openData(page, file('long.csv', 'a\n' + 'x'.repeat(40000) + '\n'));
  await page.evaluate(() => document.querySelector('[data-export="xlsx"]').click());
  await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent));
  assert.match(await status(page), /^Export failed\. Row 2 of sheet "long" has a cell with 40,000 characters/);
});
checks.push({
  tool: 'data-suite',
  name: 'LK-373 a CSV file with 130,000 rows opens',
  timeout: 120000,
  async run({ open }) {
    const page = await (await open({ plainHttp: true })).openTool('data-suite');
    page.setDefaultTimeout(90000);
    assert.match(await openData(page, file('long.csv', 'a,b\n' + Array.from({ length: 130000 }, (_, i) => `${i},x`).join('\n'))), /^Loaded long\.csv — 130000 rows/);
    assert.match(await page.locator('[data-stats-panel]').textContent(), /Min 0 · max 129999/);
  },
});
const oldWorkbook = () => Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(3000, 'old\n,')]);
check('data-suite', 'LK-377 an .xls file is refused and the open workbook stays', async (session) => {
  const page = await session.openTool('data-suite');
  await openData(page, file('mine.csv', 'a,b\n1,2\n'));
  assert.match(await openData(page, file('book.xls', oldWorkbook())), /old Excel format \(\.xls\).*save it as \.xlsx/);
  assert.match(await openData(page, file('book.csv', Buffer.from([1, 0, 2, 0, 65, 0]))), /does not hold text/);
  assert.deepEqual(await grid(page), [['a', 'b'], ['1', '2']]);
});
check('data-suite', 'LK-377 text files open in UTF-16, Windows-1252 and with a zero byte', async (session) => {
  const page = await session.openTool('data-suite');
  const table = [['Name', 'City'], ['Zoë', 'Köln']], text = 'Name\tCity\r\nZoë\tKöln\r\n', wide = (value) => Buffer.from('\ufeff' + value, 'utf16le');
  const opens = async (name, bytes, expected, rest = '') => {
    // A new workbook, so that an earlier result does not count.
    await page.evaluate(() => document.querySelector('[data-menu-action="new-book"]').click());
    const [rows, columns] = [[expected.length - 1, 'row'], [expected[0].length, 'column']].map(([count, word]) => `${count} ${word}${count === 1 ? '' : 's'}`);
    assert.equal(await openData(page, file(name, bytes)), `Loaded ${name} — ${rows} × ${columns}.${rest}`);
    assert.deepEqual(await grid(page), expected, name);
  };
  await opens('excel-unicode.txt', wide(text), table);
  await opens('big-endian.tsv', wide(text).swap16(), table);
  for (const bytes of [wide('[{"Name":"Zoë","City":"Köln"}]'), wide('[{"Name":"Zoë","City":"Köln"}]').swap16()]) await opens('list.json', bytes, table);
  await opens('lines.ndjson', wide('{"Name":"Zoë","City":"Köln"}\n'), table);
  await opens('windows.csv', Buffer.from('Name,City\nZoë,Köln\n', 'latin1'), table, ' The text is not valid UTF-8 and does not name its encoding, so it was read as Windows-1252.');
  await opens('nul.csv', 'id,note\n1,\0\n2,ok\n', [['id', 'note'], ['1', '\0'], ['2', 'ok']]);
  assert.deepEqual(values((await exportedSheets(page))[0])[2], [2, 'ok']);
});
check('data-suite', 'LK-377 Your Files does not send .xls files to Data Studio', async (session) => {
  const page = await session.openTool('word-counter');
  await page.evaluate(() => {
    const entry = (id, name) => ({ id, name, tool: 'zip-extract', toolName: 'ZIP', time: 1, size: 3, mime: 'application/octet-stream', text: 'a,b', blobId: null });
    localStorage.setItem('localkit:your-files', JSON.stringify([entry('f1', 'book.xls'), entry('f2', 'book.xlsx')]));
  });
  await page.goto('about:blank');
  await page.goto(session.origin + '/#/gallery');
  const targets = async (id) => {
    await page.evaluate((id) => document.querySelector(`[data-lib-row="${id}"] [data-action="lib-open-with"]`).click(), id);
    await page.waitForSelector(`#lib-open-dialog[open] [data-lib-target][data-id="${id}"]`);
    return page.locator('[data-lib-targets] [data-lib-target]').evaluateAll((nodes) => nodes.map((node) => node.dataset.libTarget));
  };
  await page.waitForSelector('[data-lib-row="f1"]');
  assert.ok((await targets('f2')).includes('data-suite'));
  assert.ok(!(await targets('f1')).includes('data-suite'));
});

const plan = () => book((workbook) => {
  const sheet = workbook.addWorksheet('Plan');
  sheet.addRow(['Quarter plan']);
  sheet.mergeCells('A1:C1');
  sheet.addRow(['Task', 'Start', 'Day']);
  sheet.addRow(['Call', 9.5 / 24, utc(2024, 2, 5)]);
  sheet.getCell('A5').value = 'Lunch';
  sheet.getCell('B5').value = 0.5;
  for (const address of ['B3', 'B5']) sheet.getCell(address).numFmt = 'h:mm';
  sheet.getCell('C3').numFmt = 'yyyy-mm-dd';
  for (const name of ['売上', '在庫', 'Budget 2025', 'Budget+2025']) workbook.addWorksheet(name).getCell('A1').value = name;
});
check('spreadsheet-studio', 'LK-510 times, dates, merged titles and empty rows', async (session) => {
  const result = await session.runTool('spreadsheet-studio', { files: file('plan.xlsx', await plan()) });
  assert.equal(result.files[0].bytes.toString(), 'Quarter plan,,\nTask,Start,Day\nCall,09:30,2024-03-05\n,,\nLunch,12:00,\n');
  assert.equal(result.stats.Rows, '5');
});
check('spreadsheet-studio', 'LK-510 midnight in the format h:mmAM/PM is 00:00', async (session) => {
  const source = await book((workbook) => {
    const sheet = workbook.addWorksheet('S');
    sheet.addRows([['Open', 'Close'], [0, 0.5], [0.25, 0]]);
    for (const column of [1, 2]) sheet.getColumn(column).numFmt = 'h:mmAM/PM';
  });
  const result = await session.runTool('spreadsheet-studio', { files: file('hours.xlsx', source) });
  assert.equal(result.files[0].bytes.toString(), 'Open,Close\n00:00,12:00\n06:00,00:00\n');
});
check('spreadsheet-studio', 'LK-509 a sheet name in other letter case works, and an unknown one is an error', async (session) => {
  const files = file('plan.xlsx', await plan());
  assert.equal((await session.runTool('spreadsheet-studio', { files, sheet: 'budget 2025' })).stats['Selected sheet'], 'Budget 2025');
  assert.match((await session.runTool('spreadsheet-studio', { files, sheet: 'Budgets 2025' })).error, /no sheet named "Budgets 2025".*売上/);
});
// Stands in for a folder on disk and keeps what is written.
const folder = () => {
  window.written = {};
  window.showDirectoryPicker = async () => ({
    getFileHandle: async (name, { create = false } = {}) => {
      if (!create && !(name in window.written)) throw new DOMException('There is no such file.', 'NotFoundError');
      if (/[\\/:*?"<>|]/.test(name)) throw new TypeError('Name is not allowed.');
      return { createWritable: async () => ({ write: async (blob) => { window.written[name] = await blob.text(); }, close: async () => {} }) };
    },
  });
};
check('spreadsheet-studio', 'LK-461 every sheet is saved to the folder under its own name', async (session) => {
  const { files } = await session.runTool('spreadsheet-studio', { files: file('plan.xlsx', await plan()), mode: 'CSV for every sheet' });
  assert.deepEqual(files.map(({ name }) => name), ['Plan.csv', '売上.csv', '在庫.csv', 'Budget 2025.csv', 'Budget+2025.csv']);
  await session.page.click('[data-action="save-folder"]');
  await session.page.waitForFunction(() => Object.keys(window.written).length === 5);
  assert.equal(await session.page.evaluate(() => window.written['在庫.csv']), '在庫\n');
}, { init: folder });
check('line-ending-converter', 'LK-461 files with the same name are numbered when they are saved to a folder', async (session) => {
  const { page } = session;
  const same = (text) => ({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await session.runTool('line-ending-converter', { files: [same('first\n'), same('second\n')] });
  await page.click('[data-action="save-folder"]');
  await page.waitForFunction(() => Object.keys(window.written).length === 2);
  assert.deepEqual(await page.evaluate(() => window.written), { 'notes.txt': 'first\n', 'notes-2.txt': 'second\n' });
}, { init: folder });

const collection = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }, { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]] }] };
check('geojson-studio', 'LK-153 a building outline survives the default tolerance', async (session) => {
  const ring = [[10, 10], [10.0005, 10], [10.0005, 10.0005], [10, 10.0005], [10, 10]];
  const result = await session.runTool('geojson-studio', { mode: 'Simplify', input: JSON.stringify({ type: 'Polygon', coordinates: [ring] }) });
  assert.deepEqual(JSON.parse(result.files[0].bytes).coordinates, [ring]);
});
check('geojson-studio', 'LK-513 the contents of a GeometryCollection are drawn, with holes left open', async (session) => {
  const result = await session.runTool('geojson-studio', { input: JSON.stringify(collection) });
  assert.equal(result.stats?.Coordinates, '11', result.error);
  const [inside, hole] = await session.page.locator('#result canvas').evaluate((canvas) => [[240, 370], [330, 170]].map(([x, y]) => canvas.getContext('2d').getImageData(x, y, 1, 1).data[1]));
  assert.ok(inside > hole + 15, `green is ${inside} in the polygon and ${hole} in its hole`);
});
const track = (...segments) => `<gpx><trk>${segments.map((points) => `<trkseg>${points.map(([lat, lon, ele]) => `<trkpt${lat === undefined ? '' : ` lat="${lat}" lon="${lon}"`}>${ele === undefined ? '' : `<ele>${ele}</ele>`}</trkpt>`).join('')}</trkseg>`).join('')}</trk></gpx>`;
// The distances were computed with the haversine formula in Python (radius 6371 km).
check('gpx-analyzer', 'LK-514 the gap between two segments is no distance and no climb', async (session) => {
  const input = track([[50, 8, 300], [50.01, 8, 310]], [[51, 9, 600], [51.01, 9.02, 610]]);
  const { stats } = await session.runTool('gpx-analyzer', { input });
  assert.ok(Math.abs(stats['Distance (km)'] - 2.899331241935867) < 1e-9, stats['Distance (km)']);
  assert.deepEqual([stats['Elevation gain (m)'], stats['Elevation loss (m)'], stats.Segments], ['20', '0', '2']);
});
check('gpx-analyzer', 'LK-867 points without coordinates and empty elevations are left out', async (session) => {
  const { stats } = await session.runTool('gpx-analyzer', { input: track([[50, 8, 300], [undefined, undefined, 300], [50.005, 8, ''], [50.01, 8, 305]]) });
  assert.ok(Math.abs(stats['Distance (km)'] - 1.1119492664455182) < 1e-9, stats['Distance (km)']);
  assert.deepEqual([stats.Points, stats['Elevation gain (m)'], stats['Elevation loss (m)']], ['3', '5', '0']);
  assert.match((await session.runTool('gpx-analyzer', { input: track([[undefined]]) })).error, /both a latitude and a longitude/);
});
check('gpx-analyzer', 'LK-514 a point that passes several kilometres at once is one split', async (session) => {
  const points = [[50, 10, 0], [50.0089, 10, 5], [50.0091, 10, 6], [50.045, 10, 20], [50.05, 10, 25]];
  const input = `<gpx><trk><trkseg>${points.map(([lat, lon, minute]) => `<trkpt lat="${lat}" lon="${lon}"><time>2024-01-01T10:${String(minute).padStart(2, '0')}:00Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
  const { table } = await session.runTool('gpx-analyzer', { input });
  assert.deepEqual(table.map((row) => row.slice(0, 2)), [['Split 1 km', '2024-01-01T10:06:00Z'], ['Split 2 to 5 km', '2024-01-01T10:20:00Z']]);
  // 0.0091 and 0.045 degrees of latitude on a sphere with a radius of 6371 km.
  assert.deepEqual(table.map((row) => Number.parseFloat(row[2]).toFixed(6)), ['1.011874', '5.003772']);
});
check('sqlite-viewer', 'LK-866 a search table with an unknown tokenizer does not hide the other tables', async (session) => {
  const { default: initSqlJs } = await import('sql.js');
  const db = new (await initSqlJs()).Database();
  db.run("CREATE VIRTUAL TABLE docs USING fts3(x); PRAGMA writable_schema=ON; UPDATE sqlite_master SET sql = 'CREATE VIRTUAL TABLE docs USING fts3(x, tokenize=icu)' WHERE name = 'docs'; CREATE TABLE notes(a); INSERT INTO notes VALUES ('hello')");
  const files = file('search.db', db.export());
  const { error, table, content } = await session.runTool('sqlite-viewer', { files, query: '' });
  assert.deepEqual([error, table], [undefined, [['hello']]]);
  assert.match(content, /Cannot be read here: docs \(unknown tokenizer: icu\)\. notes was opened instead\./);
  assert.match((await session.runTool('sqlite-viewer', { files, query: 'select * from docs' })).error, /unknown tokenizer: icu/);
});
check('word-cloud-generator', 'LK-515 short Chinese, Japanese and Korean words and Hindi words count', async (session) => {
  const { table, error } = await session.runTool('word-cloud-generator', { input: "天气 今天 今天 東京 서울 भारत किताब विद्यालय दिल्ली हिन्दी hello world an it's world's" });
  assert.equal(error, undefined);
  assert.deepEqual(table.map(([word]) => word).sort(), ['今天', '天气', '東京', '서울', 'भारत', 'किताब', 'विद्यालय', 'दिल्ली', 'हिन्दी', 'hello', 'world'].sort());
});
check('word-cloud-generator', 'LK-515 word counts with thousands separators', async (session) => {
  const { table, content } = await session.runTool('word-cloud-generator', { mode: 'CSV counts', input: 'word,count\napple,1,200\n"pear, ripe",1,300\npear,"2,000"\nkiwi,7\nfig' });
  assert.deepEqual(table, [['pear', '2000'], ['pear, ripe', '1300'], ['apple', '1200'], ['kiwi', '7']]);
  assert.match(content, /thousands separators: 1,200 is 1200\..*Skipped line 6\./);
});
check('word-cloud-generator', 'LK-515 a third column is not part of the count', async (session) => {
  const counts = async (...rows) => {
    const { table, content } = await session.runTool('word-cloud-generator', { mode: 'CSV counts', input: rows.join('\n') });
    assert.doesNotMatch(content, /thousands|Skipped/);
    return table.map((row) => row.join(' '));
  };
  assert.deepEqual(await counts('word,count,rank', 'apple,5,100', 'pear,7,99', 'fig,3,250'), ['pear 7', 'apple 5', 'fig 3']);
  assert.deepEqual(await counts('word,count,rank', 'apple,5,100', 'fig,3,250'), ['apple 5', 'fig 3']);
  assert.deepEqual(await counts('apple,5,100', 'pear,7,99'), ['pear 7', 'apple 5']);
  assert.deepEqual(await counts('apple, 5, 100', 'fig, 3, 250'), ['apple 5', 'fig 3']);
  assert.deepEqual(await counts('word,count,note', 'apple,"1,200",new', 'pear,7,'), ['apple 1200', 'pear 7']);
});
check('word-cloud-generator', 'a picture that the browser cannot save is reported', async (session) => {
  assert.match((await session.runTool('word-cloud-generator', {})).error ?? 'no error', /could not save a PNG picture/);
}, { init: () => { HTMLCanvasElement.prototype.toBlob = function (done) { done(null); }; } });
// Heights of the bars in one column of a Sankey diagram, and the height of the picture.
const bars = (page, x) => page.locator('#result canvas').evaluate((canvas, x) => {
  const at = x < 0 ? canvas.width + x : x, data = canvas.getContext('2d').getImageData(at, 0, 1, canvas.height).data, runs = [];
  for (let y = 0, on = false; y < canvas.height; y++) {
    const bright = data[y * 4] + data[y * 4 + 1] + data[y * 4 + 2] > 400;
    if (bright && !on) runs.push([y, y]);
    if (bright) runs.at(-1)[1] = y;
    on = bright;
  }
  return { height: canvas.height, runs: runs.map(([from, to]) => to - from + 1), end: runs.at(-1)?.[1] };
}, x);
check('sankey-generator', 'LK-154 every node fits into the picture', async (session) => {
  for (const count of [6, 12, 60]) {
    await session.runTool('sankey-generator', { input: Array.from({ length: count }, (_, i) => `from ${i} > to ${i} > 5`).join('\n') });
    for (const x of [163, -203]) {
      const { height, runs, end } = await bars(session.page, x);
      assert.equal(runs.length, count, `${runs.length} of ${count} bars are visible`);
      assert.ok(end < height - 20 && Math.max(...runs) - Math.min(...runs) <= 1, `bars of ${runs} pixels end at ${end} of ${height}`);
    }
  }
  await session.runTool('sankey-generator', { input: 'a > b > 30\na > c > 10' });
  const { runs: [big, small] } = await bars(session.page, -203);
  assert.ok(Math.abs(big / small - 3) < 0.1, `30 and 10 give bars of ${big} and ${small} pixels`);
});
check('sankey-generator', 'LK-516 values such as 2,500 count, arrows are read and skipped lines are named', async (session) => {
  const { stats, table, content } = await session.runTool('sankey-generator', { input: 'rent > bank > 2,500\nfood > card > 300\n\nfuel -> card -> 40.5\nbad line\nx > y > many' });
  assert.deepEqual([stats['Total flow'], stats.Links], ['2840.5', '3']);
  assert.deepEqual(table, [['rent', '2500'], ['food', '300'], ['fuel', '40.5']]);
  assert.match(content, /Skipped 2 lines: 5, 6\./);
});
check('json-graph-viewer', 'LK-868 a wide nested list is drawn quickly, up to a limit that is named', async (session) => {
  const nest = (depth) => (depth ? Array.from({ length: 14 }, () => nest(depth - 1)) : 1);
  // Version 1.1.0 looks through all nodes for every node and blocks the page for longer than the time limit.
  const { stats, content } = await session.runTool('json-graph-viewer', { files: file('wide.json', JSON.stringify(nest(4))) });
  assert.equal(stats.Nodes, '5000');
  assert.match(content, /Only the first 5,000 nodes are drawn\./);
});
export { checks };
