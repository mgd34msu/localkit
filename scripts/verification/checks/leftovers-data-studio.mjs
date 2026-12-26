// Checks of Data Studio, and of the tools that open the same files: dates and times, decimal commas, SQL and clean-ups.
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { driver } from './data-studio-grid.mjs';
import { samples as parquet } from '../data-format-samples.mjs';

export const checks = [];
const check = (name, csv, test, { timeout, ...options } = {}) => checks.push({ tool: 'data-suite', name, timeout, run: async ({ open }) => {
  const page = await (await open({ plainHttp: true, ...options })).openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  const studio = driver(page);
  if (csv !== null) await studio.load(csv);
  await test(Object.assign(studio, {
    column: async c => (await studio.grid()).map(row => row[c]),
    async sort(c, direction = 'asc') {
      await page.click('[data-data-tool="sort"]');
      await page.selectOption('[data-sort-col]', String(c));
      await page.click(`[data-sort-${direction}]`);
      return studio.column(c);
    },
    // Runs a query and returns the lines of its result, or the message after an error. The grid stays unless `replace` is true.
    async sql(query, { replace = false, wait = true } = {}) {
      await page.click('[data-data-tool="sql"]');
      await page.locator('[data-sql-replace]').evaluate((box, on) => { box.checked = on; }, replace);
      await page.fill('[data-sql]', query);
      await page.click('[data-sql-run]');
      if (wait) return studio.sqlDone();
    },
    async sqlDone() {
      await page.waitForFunction(() => document.querySelector('[data-sql-run]').textContent === 'Run SQL' && /^SQL |^The query /.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 60000 });
      const status = await studio.status();
      return status.startsWith('SQL failed') ? status : (await page.locator('[data-sql-out]').textContent()).split('\n').slice(1);
    },
  }), page);
} });
const text = (page, selector) => page.locator(selector).textContent();

check('A time with one digit for the hour counts, and dates of one column have one order', 'who,start,at\nA,10:15,2024-03-05 10:30\nB,9:30,2024-03-05 9:30\nC,08:00,2024-03-04 9:00\nD,11:45,2024-03-04 12:00\nE,8:05,3/4/2024 8:00\n', async (studio, page) => {
  assert.equal(await studio.formula('A5', '=SUM(B1:B2)'), '19:45');
  assert.equal(await studio.formula('A5', '=B1-B2'), '00:45');
  assert.equal(await studio.formula('A5', '=C1-C2'), '0.0416666666666667');
  await studio.cell('B1').click();
  assert.match(await studio.stats(), /text: 0[^]*Dates and times: 5 · 08:00 to 11:45/);
  assert.deepEqual(await studio.sql('SELECT max(start) AS latest, min("at") AS first FROM data'), ['latest | first', '11:45:00 | 2024-03-04 08:00:00']);
  assert.deepEqual(await studio.sort(1), ['08:00', '8:05', '9:30', '10:15', '11:45']);
  assert.deepEqual(await studio.sort(2), ['3/4/2024 8:00', '2024-03-04 9:00', '2024-03-04 12:00', '2024-03-05 9:30', '2024-03-05 10:30']);
});
check('Dates such as 05.03.2024 and 3/5/2024 are sorted, counted, grouped, queried and saved as dates', 'dotted,slashed,named\n05.03.2024,3/5/2024,5 Mar 2024\n12.01.2024,12/1/2023,"Jan 12, 2024"\n01.12.2023,10/20/2023,1 Dec 2023\n', async (studio, page) => {
  await studio.cell('B1').click();
  assert.match(await studio.stats(), /Dates and times: 3 · 10\/20\/2023 to 3\/5\/2024\s+10\/20\/2023 is read as 2023-10-20/);
  assert.equal(await studio.formula('A3', '=A1-A2'), '53');
  await page.click('[data-undo-btn]');
  assert.deepEqual(await studio.sql('SELECT max(dotted) AS a, year(max(slashed)) AS b, min(named) AS c FROM data'), ['a | b | c', '2024-03-05 | 2024 | 2023-12-01']);
  const { worksheets: [sheet] } = await new ExcelJS.Workbook().xlsx.load(await studio.bytes('xlsx'));
  const cells = [sheet.getCell('A2'), sheet.getCell('B2'), sheet.getCell('C2')];
  assert.deepEqual(cells.map(cell => cell.value.toISOString()), Array(3).fill('2024-03-05T00:00:00.000Z'));
  assert.deepEqual(cells.map(cell => cell.numFmt.replace('[$-409]', '').replaceAll('\\', '')), ['dd.mm.yyyy', 'm/d/yyyy', 'd mmm yyyy']);
  assert.deepEqual(await studio.sort(0), ['01.12.2023', '12.01.2024', '05.03.2024']);
  assert.deepEqual(await studio.sort(1, 'desc'), ['3/5/2024', '12/1/2023', '10/20/2023']);
  assert.deepEqual(await studio.sort(2), ['1 Dec 2023', 'Jan 12, 2024', '5 Mar 2024']);
  await page.click('[data-data-tool="pivot"]');
  await page.selectOption('[data-pivot-group]', '0');
  await page.selectOption('[data-pivot-agg]', 'count');
  await page.click('[data-pivot]');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-pivot-body] tr')].map(line => line.cells[0].textContent)), ['01.12.2023', '12.01.2024', '05.03.2024']);
});
for (const field of ['cell', 'formula bar', 'header']) check(`Text that is being typed into a ${field} when an SQL result arrives stays`, 'name,n\nAda,1\nAlan,2\nGrace,3\n', async (studio, page) => {
  await studio.sql('SELECT name, (SELECT count(*) FROM range(40000) a, range(9000) b WHERE a.range % 7 = b.range % 5) AS n FROM data', { replace: true, wait: false });
  const input = field === 'cell' ? studio.cell('A2') : field === 'header' ? page.locator('[data-header="0"]') : page.locator('[data-formula-bar]');
  if (field === 'formula bar') await studio.cell('A2').click();
  await input.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('MY LONG');
  await studio.sqlDone();
  assert.match(await studio.status(), /The grid stays as it is, because you changed the table/);
  await page.keyboard.type(' NOTE');
  await page.locator('[data-filter-text]').evaluate(() => document.activeElement.blur());
  assert.equal(field === 'header' ? (await studio.heads())[0] : (await studio.column(0))[1], 'MY LONG NOTE');
  assert.equal((await studio.column(1)).join(), '1,2,3');
}, { timeout: 90000 });
check('A formula that is being typed when an SQL result arrives stays a formula', 'a,b\n4,\n5,\n', async (studio, page) => {
  await studio.sql('SELECT a, (SELECT count(*) FROM range(40000) a, range(9000) b WHERE a.range % 7 = b.range % 5) AS b FROM data', { replace: true, wait: false });
  await studio.cell('B1').click();
  await page.keyboard.type('=A1+A2');
  await studio.sqlDone();
  assert.equal(await studio.cell('B1').inputValue(), '=A1+A2');
  await page.keyboard.type('*2');
  await page.keyboard.press('Enter');
  assert.deepEqual(await studio.grid(), [['4', '14'], ['5', '']]);
}, { timeout: 90000 });
check('Every query sees the sheet, whatever an earlier one has called data', 'Name,City\nAda,London\nAlan,Bath\nGrace,York\n', async (studio, page) => {
  let started = 0;
  page.on('worker', () => { started++; });
  const count = async () => (await studio.sql('SELECT count(*) AS n FROM data'))[1];
  for (const query of ['CREATE TEMP TABLE data AS SELECT Name FROM data LIMIT 1', 'CREATE TEMP VIEW data AS SELECT 1 AS one', 'DROP TABLE data; CREATE VIEW data AS SELECT 1 AS one', 'DROP TABLE data; CREATE TABLE "DATA" AS SELECT 7 AS seven',
    'BEGIN; DELETE FROM data', 'START TRANSACTION', "ATTACH ':memory:' AS other; USE other; CREATE TABLE data AS SELECT 5 AS five", '-- note\nDELETE FROM data', 'DELETE FROM data', 'BEGIN; SELECT x FROM nowhere', 'CREATE TEMP TABLE data AS SELECT 1 AS one; CREATE OR REPLACE TABLE main.data AS SELECT 2 AS two']) {
    await studio.sql(query);
    assert.equal(await count(), '3', query);
  }
  await studio.sql('CREATE TEMP TABLE data AS SELECT Name FROM data LIMIT 1');
  await studio.type('A1', 'Changed');
  assert.deepEqual(await studio.sql('SELECT Name FROM data'), ['Name', 'Changed', 'Alan', 'Grace']);
  await studio.load('Region,Discount\nN,1\nS,2\n', 'other.csv');
  assert.deepEqual(await studio.sql("SELECT Discount FROM data WHERE Region = 'N'"), ['Discount', '1']);
  assert.equal(started, 1);
  // Here the old table cannot go, because another one needs it. The engine starts again.
  await studio.sql('CREATE UNIQUE INDEX i ON data(Discount); ALTER TABLE data ADD PRIMARY KEY (Discount); CREATE TABLE child(d BIGINT REFERENCES data(Discount))');
  assert.equal(await count(), '2');
}, { timeout: 90000 });
check('Only numbers that come from a column are written like it', 'Region,Discount,Day,Price,Cost\nN,100%,2024-01-05,$3,3\nS,5%,,$8,8\nE,50%,,$10,3\n', async studio => {
  assert.deepEqual(await studio.sql("SELECT COUNT(*) AS Discount FROM data WHERE Region = 'N'"), ['Discount', '1']);
  assert.deepEqual(await studio.sql('SELECT COUNT(*) AS Price FROM data'), ['Price', '3']);
  assert.deepEqual(await studio.sql('SELECT Region, Cost AS Price FROM data ORDER BY Price, Region;'), ['Region | Price', 'E | 3', 'N | 3', 'S | 8']);
  assert.deepEqual(await studio.sql('SELECT Region, Price, Discount FROM data WHERE Price > 4 ORDER BY Discount DESC'), ['Region | Price | Discount', 'E | $10 | 50%', 'S | $8 | 5%']);
  assert.deepEqual(await studio.sql('WITH x AS (SELECT max(Price) AS top FROM data) SELECT top AS Price FROM x'), ['Price', '$10']);
  assert.deepEqual(await studio.sql('SELECT count(*) AS n FROM data'), ['n', '3']);
  assert.deepEqual(await studio.sql('SELECT 1 AS a; SELECT Price FROM data WHERE Price > 8; '), ['Price', '$10']);
  assert.deepEqual(await studio.sql('SELECT 1 AS a; SELECT count(*) AS Price FROM data'), ['Price', '3']);
  await studio.sql('SELECT COUNT(*) AS Discount FROM data WHERE Cost = 8', { replace: true });
  assert.deepEqual([await studio.heads(), await studio.grid()], [['Discount'], [['1']]]);
}, { timeout: 60000 });
check('In a file with semicolons 1,250 is 1.25 everywhere', 'item;kg\nA;1,250\nB;2,500\nC;10,500\nD;9\n', async (studio, page) => {
  assert.match(await studio.status(), /separated by semicolons\. The comma in its numbers is the decimal sign: 1,250 is 1\.250\./);
  await studio.cell('B1').click();
  assert.match(await studio.stats(), /Sum 23,25 · avg 5,8125/);
  assert.equal(await studio.formula('A4', '=SUM(B1:B2)'), '3,75');
  await page.click('[data-undo-btn]');
  assert.deepEqual(await studio.sql('SELECT SUM(kg) AS total FROM data'), ['total', '23,25']);
  assert.deepEqual(await studio.sort(1), ['1,250', '2,500', '9', '10,500']);
  await studio.type('B3', '=B1*2');
  assert.equal(await studio.text('csv'), 'item;kg\nA;1,250\nB;2,500\nD;2,5\nC;10,500');
  assert.deepEqual(JSON.parse(await studio.text('json')).map(({ kg }) => kg), [1.25, 2.5, 2.5, 10.5]);
  const { worksheets: [sheet] } = await new ExcelJS.Workbook().xlsx.load(await studio.bytes('xlsx'));
  assert.deepEqual([sheet.getCell('B2').value, sheet.getCell('B4').value.result], [1.25, 2.5]);
  await studio.load('item,kg\nA,"1,250"\nB,"2,500"\n', 'commas.csv');
  await studio.cell('B1').click();
  assert.match(await studio.stats(), /Sum 3750 /);
});
check('Clean-ups keep the rows and columns that a formula needs', 'a,b,c\n5,,=A1+B1\n7,,\n', async (studio, page) => {
  await studio.menu('clean');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['5', '', '5'], ['7', '', '']], 'Trimmed cells and dropped empty rows and columns. 1 empty column stays, because formulas use it.']);
  await studio.load('a,b\n5,\n5,\n7,=A2+A3\n', 'twice.csv');
  await studio.menu('dedupe');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['5', ''], ['5', ''], ['7', '12']], '1 duplicate row stays, because formulas use it.']);
  await studio.load('a,b\n5,\n5,\n7,=A1+A3\n', 'once.csv');
  await studio.menu('dedupe');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['5', ''], ['7', '12']], 'Removed 1 duplicate row.']);
});
check('A large block goes quickly into a filtered sheet', 'name,city\nAda,London\nBob,Rome\nCy,London\n', async (studio, page) => {
  await studio.filter('London');
  const used = await page.evaluate(() => {
    const input = document.querySelector('[data-cell-r="0"][data-cell-c="0"]'), data = new DataTransfer();
    data.setData('text/plain', Array.from({ length: 60000 }, (_, i) => `n${i}\tc${i}`).join('\n'));
    input.focus();
    const start = performance.now();
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    return performance.now() - start;
  });
  assert.ok(used < 4000, used + ' ms');
  assert.match(await text(page, '[data-stats]'), /60001 rows × 2 columns · filter showing 60000 rows/);
  assert.deepEqual((await studio.grid()).slice(0, 3), [['n0', 'c0'], ['n1', 'c1'], ['n2', 'c2']]);
  await page.click('[data-clear-filter]');
  assert.deepEqual((await studio.grid()).slice(0, 4), [['n0', 'c0'], ['Bob', 'Rome'], ['n1', 'c1'], ['n2', 'c2']]);
}, { timeout: 120000 });
check('Comparing dates and times with text gives a hint', 'Region,Day,Clock,Moment\nN,2024-01-05,09:30,2024-01-05 09:30\nS,,,\n', async studio => {
  for (const [name, words] of [['Day', 'dates'], ['Clock', 'times'], ['Moment', 'dates with time']]) {
    assert.equal(await studio.sql(`SELECT Region FROM data WHERE ${name} = ''`), `SQL failed: ${name} has ${words}. To find empty cells write ${name} IS NULL.`);
    assert.match(await studio.sql(`SELECT Region FROM data WHERE ${name} = 'abc'`), new RegExp(`^SQL failed: ${name} has ${words}\\. In a query write them as '.*'\\. To compare the column with other text write CAST\\(${name} AS VARCHAR\\)\\.$`));
  }
}, { timeout: 60000 });
check('Another separator changes only the sheet in view', 'x,y\n1,2\n', async (studio, page) => {
  await studio.sheet('contacts');
  const before = await studio.grid();
  await page.selectOption('[data-separator]', ';', { force: true });
  assert.deepEqual([await studio.status(), await studio.grid()], ['The next CSV or TSV file is read with this separator.', before]);
  await page.click('[data-sheet-tab]');
  assert.deepEqual([await studio.heads(), await studio.grid()], [['x', 'y'], [['1', '2']]]);
  await page.selectOption('[data-separator]', '|', { force: true });
  assert.deepEqual([await studio.heads(), await studio.grid()], [['x,y'], [['1,2']]]);
});
check('The sort mark goes with the column that Undo takes away', null, async (studio, page) => {
  await studio.sheet('contacts');
  await studio.menu('add-col');
  await page.click('[data-sort-head="4"]');
  await page.click('[data-undo-btn]');
  assert.deepEqual([(await studio.heads()).length, await text(page, '[data-stats]')], [4, await text(page, '[data-stats]').then(line => line.replace(/ · sorted by .*/, ''))]);
});
check('Loading a pivot closes the preview of an earlier one, and a new workbook has no chart', null, async (studio, page) => {
  await studio.sheet('sales');
  await page.click('[data-data-tool="pivot"]');
  await page.click('[data-pivot]');
  assert.equal(await page.isVisible('[data-pivot-result]'), true);
  await page.locator('[data-pivot-replace]').evaluate(box => { box.checked = true; });
  await page.click('[data-pivot]');
  assert.equal(await page.isVisible('[data-pivot-result]'), false);
  await page.click('[data-undo-btn]');
  await page.click('[data-data-tool="chart"]');
  await page.selectOption('[data-chart-val]', '2');
  await page.click('[data-chart-draw]');
  assert.match(await page.getAttribute('[data-chart]', 'aria-label'), /^Chart: bar of Units by Month/);
  await page.click('[data-data-tool="select"]');
  await studio.menu('new-book');
  assert.deepEqual([await page.isVisible('[data-chart-panel]'), await page.getAttribute('[data-chart]', 'aria-label')], [false, 'Chart']);
  await studio.menu('chart-png');
  assert.equal(await studio.status(), 'Draw a chart first.');
});
check('Messages of the filter and of the dialog for new sheets fit what happens', null, async (studio, page) => {
  await studio.sheet('contacts');
  const filtered = async text => { await studio.filter(text); return studio.status(); };
  assert.deepEqual([await filtered(''), await filtered('London'), await filtered('Austin')], ['Showing all rows.', '2 rows match "London".', '1 row matches "Austin".']);
  await page.click('[data-sheet-add]');
  await page.click('[data-template-preset="blank"]');
  await page.fill('[data-create-rows]', '0');
  assert.equal(await text(page, '[data-create-summary]'), '1 row × 3 columns');
  await page.fill('[data-create-name]', 'Empty');
  await page.click('[data-create-go]');
  assert.equal(await studio.status(), 'Created sheet "Empty" — 1 row × 3 columns.');
});
check('A damaged line of an NDJSON file has one place, and TRUE and columns without a name are the same everywhere', 'f,,x\nTRUE,1,2\ntrue,3,4\n', async (studio, page) => {
  assert.deepEqual(JSON.parse(await studio.text('json')), [{ f: true, col2: 1, x: 2 }, { f: true, col2: 3, x: 4 }]);
  assert.deepEqual(await studio.sql('SELECT col2 FROM data WHERE f'), ['col2', '1', '3']);
  await page.locator('[data-open]').setInputFiles({ name: 'x.ndjson', mimeType: 'application/json', buffer: Buffer.from('{"a":1}\n{"a":2}\n{bad') });
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Could not open'));
  assert.match(await studio.status(), /^Could not open that file as table data\. Line 3: expected (?:property name or '\}' \(character 2\)|'\}')$/i);
});
for (const tool of ['sql-playground', 'duckdb-explorer']) checks.push({ tool, name: "Excel's first line sep=; and decimal commas are read as in Data Studio", async run({ open }) {
  const page = await (await open({ plainHttp: true })).openTool(tool), files = { name: 'sep.csv', mimeType: 'text/csv', buffer: Buffer.from('sep=;\r\nname;kg\r\nA;1,250\r\nB;2,500\r\n') };
  await page.locator('[name=files]').setInputFiles(files);
  await page.locator('[name=query]').fill('select name, kg * 2 as twice from data order by name');
  await page.locator('#run').click();
  await page.waitForFunction(() => document.querySelector('#result table tbody tr'), null, { timeout: 60000 });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#result table tbody tr')].slice(-2).map(row => [...row.cells].map(cell => cell.textContent))), [['A', '2.5'], ['B', '5']]);
  assert.match(await page.locator('#result').textContent(), /The comma in its numbers is the decimal sign: 1,250 is 1\.250\./);
} });
checks.push({ tool: 'duckdb-explorer', name: 'decimal commas are read in files that also have comments, a title, uneven rows or other quotes', timeout: 170000, async run({ open }) {
  const session = await open({ plainHttp: true }), sum = [['3.75']];
  for (const [name, csv, column = 'kg', expected = sum] of [
    ['comments', '# made by x\nname;kg\n# note\nA;1,25\nB;2,5\n'], ['rows with #', 'id;kg\n#1;1,25\n#2;2,5\n'], ['a title', 'Report 2024\n\nname;kg\nA;1,25\nB;2,5\n'],
    ['sep= and other line ends', 'sep=;\r\nname;kg\r\nA;1,25\nB;2,5\r\n'], ['short rows', 'name;kg;x\nA;1,25\nB;2,5;1\nC;0\n'], ['extra cells', 'name;kg\nA;1,25;9,5\nB;2,5\nC;0;8,25\n'],
    ['quotes', 'name;kg\n"A;a";"1,25"\n"B ""x""";2,5\n'], ['points for thousands', 'name;kg\nA;1.234,50\nB;2,5\n', 'kg', [['1237']]], ['single quotes', "name;kg\n'A;a';1\n'B;b';2\n", 'kg', [['3']]],
    ['commas between the cells', 'name,kg\nA,1.25\nB,2.5\n'],
  ]) {
    const { table, error } = await session.runTool('duckdb-explorer', { files: { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }, query: `SELECT sum(${column}) AS total FROM data` });
    assert.deepEqual([name, error, table], [name, undefined, expected]);
  }
} });

// ---- Using it from beginning to end
const tabs = page => page.locator('[data-sheet-tab]').allTextContents();
const picture = page => page.locator('[data-chart]').evaluate(canvas => canvas.toDataURL());
const field = (page, selector) => page.locator(selector).inputValue();
const focused = page => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent);

check('A line chart of 100,000 jumping values does not freeze the page', null, async (studio, page) => {
  let seed = 7;
  const jump = () => (seed = seed * 48271 % 2147483647) % 10000 / 10;
  await studio.load('n,v\n' + Array.from({ length: 100000 }, (_, i) => `${i},${jump()}`).join('\n') + '\n');
  await page.click('[data-data-tool="chart"]');
  await page.selectOption('[data-chart-type]', 'line');
  await page.selectOption('[data-chart-val]', '1');
  // The page is measured until it has shown the chart. As one path it took more than a minute.
  const time = await page.evaluate(async () => {
    const start = performance.now();
    document.querySelector('[data-chart-draw]').click();
    await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
    document.querySelector('[data-chart]').getContext('2d').getImageData(0, 0, 1, 1);
    return performance.now() - start;
  });
  assert.match(await studio.status(), /^Chart drawn: line of v by n\./);
  assert.ok(time < 20000, `${Math.round(time)} ms`);
}, { timeout: 170000 });
check('An Excel file keeps the formulas that can be calculated, and names the others', null, async (studio, page) => {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('Order');
  sheet.addRows([['Item', 'Qty', 'Price', 'Net', 'Gross', 'Note'], ['Pen', 3, 1.5, { formula: 'B2*C2', result: 4.5 }, { formula: 'D2*(1+$C$4)', result: 5.355 }, { formula: 'IF(B2>1,"many","one")', result: 'many' }],
    ['Cup', 2, 4, { formula: 'B3*C3', result: 8 }, { formula: 'SUM(D1:D3)', result: 12.5 }, { formula: 'ROUND(D3,0)', result: 8 }], ['Tax', null, 0.19, { formula: 'AVERAGE(D2:D3)' }, { formula: 'SUM(D2:D3)', result: 99 }]]);
  sheet.getCell('C4').numFmt = '0%';
  await page.locator('[data-open]').setInputFiles({ name: 'order.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded order.xlsx'));
  assert.equal(await studio.status(), 'Loaded order.xlsx — 1 sheet. 3 formulas became fixed values, because Data Studio cannot calculate them like the file.');
  assert.deepEqual(await studio.grid(), [['Pen', '3', '1.5', '4.5', '5.355', 'many'], ['Cup', '2', '4', '8', '12.5', '8'], ['Tax', '', '19%', '6.25', '99', '']]);
  await studio.cell('E1').click();
  assert.equal(await studio.barText(), '=D1*(1+$C$3)');
  await studio.type('B1', '30');
  assert.deepEqual((await studio.grid()).map(row => row.slice(3, 5)), [['45', '53.55'], ['8', '53'], ['26.5', '99']]);
  // Its own export opens the same.
  await page.locator('[data-open]').setInputFiles({ name: 'again.xlsx', mimeType: 'application/octet-stream', buffer: await studio.bytes('xlsx') });
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded again.xlsx'));
  assert.equal(await studio.status(), 'Loaded again.xlsx — 1 sheet. Added as a new sheet.');
  await studio.cell('E2').click();
  assert.deepEqual([await studio.barText(), await studio.shown('E2')], ['=SUM(D1:D2)', '53']);
});
check('Numbers from an Excel file are written as there', 'a,b,c,d,e\n12%,"$1,200.50",(50.00),1.50,"1,250"\n7.5%,$3.00,2.00,2.00,3\n', async (studio, page) => {
  const before = await studio.grid(), buffer = await studio.bytes('xlsx');
  await page.locator('[data-open]').setInputFiles({ name: 'again.xlsx', mimeType: 'application/octet-stream', buffer });
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded again.xlsx'));
  assert.deepEqual(await studio.grid(), before);
  assert.equal(await studio.formula('A2', '=SUM(B1:E1)'), '2402');
});
check('A long sheet name is shortened, and the lines about the sheet wrap', 'a\n1\n', async (studio, page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await studio.load('b\n1\n', 'sales_report_2024_Q3_final_version_exported_from_crm_system.csv');
  const wide = await page.evaluate(() => [...document.querySelectorAll('[data-sheet-close], [data-sheet-tab], [data-stats], [data-sheet-info], #tool-widget [role=status]')]
    .filter(node => node.getBoundingClientRect().right > innerWidth || !node.matches('[data-sheet-tab]') && node.scrollWidth > node.clientWidth + 1).map(node => node.outerHTML.slice(0, 80)));
  assert.deepEqual(wide, []);
  assert.equal(await page.locator('[data-sheet-tab]').last().getAttribute('title'), 'sales_report_2024_Q3_final_version_exported_from_crm_system');
  await page.locator('[data-sheet-close]').last().click();
  assert.deepEqual(await tabs(page), ['table']);
});
check('Sheets are chosen and closed with the keyboard', 'a\n1\n', async (studio, page) => {
  await studio.load('b\n1\n', 'two.csv');
  await studio.load('c\n1\n', 'three.csv');
  const names = () => page.getByRole('tab', { selected: true }).filter({ visible: true }).allTextContents();
  assert.deepEqual(await names(), ['three']);
  await page.locator('[data-sheet-tab="0"]').focus();
  await page.keyboard.press('Enter');
  assert.deepEqual([await names(), await focused(page)], [['table'], 'table']);
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'Close sheet table');
  await page.keyboard.press('Enter');
  assert.deepEqual([await tabs(page), await focused(page)], [['two', 'three'], 'two']);
  await page.keyboard.press('Delete');
  assert.deepEqual([await tabs(page), await studio.status()], [['three'], 'Closed sheet "two".']);
  await page.keyboard.press('Delete');
  assert.deepEqual([await tabs(page), await studio.status()], [['three'], 'Keep at least one sheet.']);
  await page.click('[data-undo-btn]');
  await studio.menu('close-sheet');
  assert.deepEqual(await tabs(page), ['three']);
});
check('Escape takes back what is being typed', 'item,qty\nPen,3\nCup,=B1*2\n', async (studio, page) => {
  await studio.cell('A1').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('OOPS');
  await page.keyboard.press('Escape');
  assert.deepEqual([await studio.cell('A1').inputValue(), await studio.focused()], ['Pen', 'Cell A1']);
  await studio.cell('B2').click();
  assert.deepEqual(await studio.grid(), [['Pen', '3'], ['Cup', '6']]);
  await page.fill('[data-formula-bar]', 'WRONG');
  await page.keyboard.press('Escape');
  assert.deepEqual([await studio.barText(), await studio.focused()], ['=B1*2', 'Cell B2']);
  await page.fill('[data-header="0"]', 'WRONG');
  await page.keyboard.press('Escape');
  await studio.cell('A2').click();
  assert.deepEqual([await studio.heads(), await studio.grid(), await page.locator('[data-undo-btn]').isDisabled()], [['item', 'qty'], [['Pen', '3'], ['Cup', '6']], true]);
});
check('F2, Shift and Ctrl let the arrow keys work inside the text of a cell', 'a,b\nPencil,two words\nx,=B1\n', async (studio, page) => {
  const place = () => page.evaluate(() => [document.activeElement.getAttribute('aria-label'), document.activeElement.selectionStart, document.activeElement.selectionEnd]);
  await studio.cell('A1').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  assert.deepEqual(await place(), ['Cell A1', 0, 1]);
  await page.keyboard.press('F2');
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await place(), ['Cell A1', 5, 5]);
  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  assert.deepEqual([(await studio.grid())[0], await studio.focused()], [['PenciXl', 'two words'], 'Cell A2']);
  await page.keyboard.press('ArrowRight');
  assert.equal(await studio.focused(), 'Cell B2'); // without F2 as before
  await page.keyboard.press('F2'); // a formula is edited in the formula bar
  assert.deepEqual([await studio.focused(), await studio.barText()], ['Formula bar', '=B1']);
  await studio.cell('B1').dblclick();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+ArrowLeft');
  assert.deepEqual(await place(), ['Cell B1', 4, 4]);
});
check('The chart goes when another sheet comes into view', null, async (studio, page) => {
  await studio.sheet('sales');
  await page.click('[data-data-tool="chart"]');
  const empty = await picture(page);
  await page.selectOption('[data-chart-val]', '3');
  await page.click('[data-chart-draw]');
  assert.notEqual(await picture(page), empty);
  await page.click('[data-data-tool="select"]');
  await page.click('[data-sheet-tab="0"]');
  await studio.menu('chart-png');
  assert.deepEqual([await page.locator('[data-chart-panel]').isVisible(), await picture(page) === empty, await studio.status()], [false, true, 'Draw a chart first.']);
});
check('Sheet names are different, and the dialog proposes a free one', null, async (studio, page) => {
  for (let i = 0; i < 3; i++) { await page.click('[data-sheet-add]'); await page.click('[data-create-go]'); }
  assert.deepEqual(await tabs(page), ['Sheet1', 'Sheet2', 'Sheet3', 'Sheet4']);
  await page.fill('[data-sheet-name]', 'sheet1');
  await page.click('[data-sheet-rename]');
  assert.deepEqual([await tabs(page), await studio.status()], [['Sheet1', 'Sheet2', 'Sheet3', 'Sheet4'], 'Another sheet is already called "sheet1". Type a different name.']);
  await page.fill('[data-sheet-name]', 'SHEET4'); // its own name in other letters
  await page.click('[data-sheet-rename]');
  assert.equal((await tabs(page)).at(-1), 'SHEET4');
});
check('Enter renames, filters and creates a sheet', 'item\nPen\nBook\nBox\n', async (studio, page) => {
  await page.fill('[data-sheet-name]', 'Budget');
  await studio.cell('A2').click();
  assert.equal(await field(page, '[data-sheet-name]'), 'Budget'); // what was typed stays
  await page.focus('[data-sheet-name]');
  await page.keyboard.press('Enter');
  assert.deepEqual([await tabs(page), await studio.status()], [['Budget'], 'Sheet renamed to "Budget".']);
  await page.click('[data-data-tool="filter"]');
  await page.fill('[data-filter-text]', 'bo');
  await page.keyboard.press('Enter');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['Book'], ['Box']], '2 rows match "bo".']);
  await page.click('[data-sheet-add]');
  await page.fill('[data-create-name]', 'ByEnter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.deepEqual([await tabs(page), await page.locator('[data-create-dialog]').isVisible()], [['Budget', 'ByEnter'], false]);
});
check('A new workbook starts without the texts and choices of the one before', 'item\nPen\n', async (studio, page) => {
  await page.fill('[data-filter-text]', 'pen', { force: true });
  await page.fill('[data-chart-title]', 'Old', { force: true });
  await page.locator('[data-export-name]').evaluate(input => { input.value = 'old'; });
  await studio.menu('new-book');
  assert.deepEqual([await field(page, '[data-filter-text]'), await field(page, '[data-chart-title]'), await field(page, '[data-export-name]'), await field(page, '[data-sheet-name]')], ['', '', 'data-studio', 'Sheet1']);
});
checks.push({ tool: 'text-suite', name: 'Enter in the first field of a new project creates it, in every Studio with that dialog', timeout: 170000, async run({ open }) {
  const session = await open({ plainHttp: true });
  for (const id of ['text-suite', 'image-editor', 'vector-suite', 'video-suite', 'audio-suite', 'document-suite', 'social-suite']) {
    const page = await session.openTool(id), name = page.locator('[data-create-name], [data-create-title]').first();
    await page.locator('[data-create-open], [data-menu-action="create"], [data-menu-action="new"]').first().evaluate(button => button.click());
    await name.waitFor();
    await name.fill('Mine');
    await name.press('Enter');
    await name.waitFor({ state: 'hidden' });
  }
} });
checks.push({ tool: 'ndjson-filter', name: 'A .jsonl result is offered to Data Studio', async run({ open }) {
  const session = await open({ plainHttp: true }), { error } = await session.runTool('ndjson-filter', {});
  assert.equal(error, undefined);
  await session.page.click('[data-action="send-to"]');
  await session.page.waitForSelector('[data-send-to]');
  const offered = await session.page.locator('[data-send-to]').evaluateAll(all => all.map(node => node.getAttribute('data-send-to')));
  assert.ok(offered.includes('data-suite'), offered.join());
} });
checks.push({ tool: 'duckdb-explorer', name: 'A Parquet file with Brotli opens', async run({ open }) {
  const session = await open({ plainHttp: true }), files = { name: 'small.parquet', mimeType: 'application/octet-stream', buffer: parquet['small-brotli.parquet'] };
  const { table, error } = await session.runTool('duckdb-explorer', { files, query: 'SELECT * FROM data LIMIT 3' });
  assert.deepEqual([error, table.length], [undefined, 3]);
} });
check('A Parquet file is not opened as text, and the message names the tool for it', 'a\n1\n', async (studio, page) => {
  await page.locator('[data-open]').setInputFiles({ name: 'small.parquet', mimeType: 'application/octet-stream', buffer: parquet['small-brotli.parquet'] });
  await page.waitForFunction(() => /small|Parquet/.test(document.querySelector('#tool-widget [role=status]').textContent) && !/^Opening/.test(document.querySelector('#tool-widget [role=status]').textContent));
  assert.deepEqual([await studio.status(), await tabs(page)], ['Could not open that file as table data. It is a Parquet file. Parquet Viewer opens it and saves it as CSV, which Data Studio can read.', ['table']]);
});
