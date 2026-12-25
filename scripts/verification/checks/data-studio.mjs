// Data Studio: sheets whose rows end before the last column, together with formulas, clean-ups and decimal commas.
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { driver } from './data-studio-grid.mjs';

const enter = async (open) => {
  const session = await open({ plainHttp: true }), page = await session.openTool('data-suite');
  return { page, studio: driver(page), errors: () => session.log.filter((line) => line.startsWith('pageerror')) };
};
const says = (page, start, timeout = 30000) =>
  page.waitForFunction((text) => document.querySelector('#tool-widget [role=status]')?.textContent.startsWith(text), start, { timeout });
const links = (page) => page.evaluate(() => [...document.querySelectorAll('[data-export-result] a, [data-export-links] a')].map((link) => link.download));
const upload = (page, name, buffer) => page.locator('[data-open]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) });
const workbook = async (bytes) => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  return book.worksheets[0];
};

export const checks = [
  {
    tool: 'data-suite',
    name: 'An Excel file with formulas and a cell in column XFD opens at once, and a clean-up keeps the empty column that a formula uses',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Far'), count = 3000;
      sheet.addRow(['No', 'Double', 'Sum', 'Uses empty']);
      for (let r = 2; r <= count + 1; r++) sheet.addRow([r, { formula: `A${r}*2`, result: 2 * r }]);
      sheet.getCell('C2').value = { formula: 'SUM(E2:XFD3)', result: 7 };
      sheet.getCell('D2').value = { formula: 'A2+H2', result: 2 };
      sheet.getCell('XFD3').value = 7;
      await upload(page, 'far.xlsx', await book.xlsx.writeBuffer());
      await says(page, 'Loaded far.xlsx', 20000);
      assert.equal(await studio.status(), 'Loaded far.xlsx — 1 sheet.');
      assert.match(await page.locator('[data-stats]').textContent(), /3000 rows × 16384 columns/);
      const row = async (r, ...columns) => Promise.all(columns.map((column) => studio.shown(column + r)));
      assert.deepEqual(await row(1, 'A', 'B', 'C', 'D'), ['2', '4', '7', '2']);
      await studio.cell('B1').click();
      assert.equal(await studio.barText(), '=A1*2');
      await studio.menu('clean');
      await says(page, 'Trimmed cells');
      assert.equal(await studio.status(), 'Trimmed cells and dropped empty rows and columns. 1 empty column stays, because formulas use it.');
      assert.match(await page.locator('[data-stats]').textContent(), /3000 rows × 6 columns/);
      assert.deepEqual([await row(1, 'A', 'B', 'C', 'D', 'E', 'F'), await row(2, 'A', 'B', 'C', 'D', 'E', 'F')], [['2', '4', '7', '2', '', ''], ['3', '6', '', '', '', '7']]);
      // A range up to XFD means the whole row and stays one.
      const own = await workbook(await studio.bytes('xlsx'));
      assert.deepEqual(['B2', 'C2', 'D2'].map((name) => [own.getCell(name).formula, own.getCell(name).result]), [['A2*2', 4], ['SUM(E2:XFD3)', 7], ['A2+E2', 2]]);
      await page.click('[data-undo-btn]');
      assert.match(await page.locator('[data-stats]').textContent(), /3000 rows × 16384 columns/);
      await studio.cell('C1').click();
      assert.equal(await studio.barText(), '=SUM(E1:XFD2)');
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A sheet with decimal commas and an added column keeps its commas, its empty cells and its files, also after a reload',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('name;price\na;1,25\nb;2,5\nb;2,5\n');
      await studio.menu('add-col');
      await studio.menu('dedupe');
      await studio.formula('C1', '=B1*2');
      assert.equal(await studio.shown('C1'), '2,5');
      const files = async () => [await studio.text('csv'), JSON.parse(await studio.text('json'))];
      const expected = ['name;price;Column C\na;1,25;2,5\nb;2,5;', [{ name: 'a', price: 1.25, 'Column C': 2.5 }, { name: 'b', price: 2.5, 'Column C': null }]];
      assert.deepEqual(await files(), expected);
      const cells = await workbook(await studio.bytes('xlsx'));
      assert.deepEqual([cells.getCell('B2').value, cells.getCell('B3').value, cells.getCell('C2').formula, cells.getCell('C2').result], [1.25, 2.5, 'B2*2', 2.5]);
      await page.waitForFunction(() => /=B1\*2/.test(localStorage.getItem('autosave-data') || Object.values(localStorage).join()));
      await page.reload();
      await says(page, 'Restored');
      assert.equal(await studio.shown('C1'), '2,5');
      assert.deepEqual(await files(), expected);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The link to a table or a chart also goes with a new workbook, a new name or a sorted table, and no link shows a file that is older than the table',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      const goes = async (make, name, change, what) => {
        await studio.menu(make);
        await page.waitForSelector('[data-export-result] a');
        assert.deepEqual(await links(page), [name, name], `before ${what}`);
        await change();
        assert.deepEqual(await links(page), [], `after ${what}`);
      };
      await studio.load('name,count\nb,1\na,2\n');
      await goes('exp:csv', 'data-studio.csv', () => studio.menu('sort:asc'), 'sorting');
      await goes('exp:xlsx', 'data-studio.xlsx', async () => { await page.fill('[data-sheet-name]', 'Stock'); await page.click('[data-sheet-rename]'); }, 'a new sheet name');
      await studio.menu('tool:chart');
      await page.selectOption('[data-chart-val]', '1');
      await page.click('[data-chart-draw]');
      await goes('chart-png', 'chart.png', () => studio.type('B1', '9'), 'typing');
      await goes('exp:json', 'data-studio.json', () => studio.menu('new-book'), 'a new workbook');
      // A change while the file is being made.
      await studio.menu('undo');
      await studio.load('name,count\nb,1\na,2\n');
      await page.evaluate(() => { for (const action of ['exp:xlsx', 'add-row']) document.querySelector(`[data-menu-action="${action}"]`).click(); });
      await says(page, 'The table was changed while the file was being made. Export it again.');
      assert.deepEqual(await links(page), []);
      assert.match((await workbook(await studio.bytes('xlsx'))).getCell('A2').value, /b/);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'After the last step that Undo or Redo can take, and after the preview of a pivot table closes, the focus is in the table',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('Month,Sales\nJan,12\nFeb,3\n');
      await studio.type('B2', '5', 'Enter');
      for (const [button, value] of [['undo', '3'], ['redo', '5']]) {
        await page.focus(`[data-${button}-btn]`);
        await page.keyboard.press('Enter');
        assert.equal(await page.locator(`[data-${button}-btn]`).isDisabled(), true);
        assert.deepEqual([await studio.focused(), await studio.shown('B2')], ['Cell B2', value], button);
      }
      // As long as there is another step, the button keeps the focus.
      await studio.type('A1', 'May', 'Enter');
      await page.focus('[data-undo-btn]');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.matches('[data-undo-btn]')), true);
      await page.click('[data-data-tool="pivot"]');
      for (const button of ['close', 'load']) {
        await page.click('[data-pivot]');
        await page.focus(`[data-pivot-${button}]`);
        await page.keyboard.press('Enter');
        assert.match(await studio.focused(), /^Cell [A-Z]\d$/, button);
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'On a phone the page goes to the settings of the chosen tool and to a new chart or pivot table, and the hint in the formula bar fits',
    async run({ open }) {
      const session = await open({ plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
      const page = await session.openTool('data-suite'), studio = driver(page);
      await page.waitForSelector('[data-cell-r="0"]');
      const bar = await page.evaluate(() => { const field = document.querySelector('[data-formula-bar]'); return { room: field.clientHeight, needs: field.scrollHeight, hint: field.placeholder }; });
      assert.ok(bar.needs <= bar.room && bar.hint, JSON.stringify(bar));
      await studio.load('name,count\n' + Array.from({ length: 500 }, (_, i) => `n${i % 7},${i}\n`).join(''));
      const top = (selector) => page.evaluate((selector) => document.querySelector(selector).getBoundingClientRect().top, selector);
      const settled = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      const inSight = async (selector, what) => { await settled(); const at = await top(selector); assert.ok(at >= 57 && at <= 684, `${what}: ${at}`); };
      const tap = async (tool) => { await page.evaluate(() => scrollTo(0, 0)); await page.tap(`[data-data-tool="${tool}"]`); };
      for (const tool of ['sort', 'filter', 'find', 'pivot', 'chart', 'sql']) {
        await tap(tool);
        await inSight(`[data-opt-data="${tool}"]`, tool);
        // A second tap with the settings in sight leaves the page where it is.
        const before = await page.evaluate(() => scrollY);
        await page.evaluate((tool) => document.querySelector(`[data-data-tool="${tool}"]`).click(), tool);
        await settled();
        assert.equal(await page.evaluate(() => scrollY), before, tool);
      }
      await tap('select');
      await settled();
      assert.equal(await page.evaluate(() => scrollY), 0);
      // The settings also open when their panel was folded.
      await page.evaluate(() => document.querySelector('[data-opt-data]').closest('.dock-panel').querySelector('[data-dock-toggle]').click());
      await tap('pivot');
      await inSight('[data-pivot-group]', 'folded');
      await page.tap('[data-pivot]');
      await inSight('[data-pivot-result]', 'pivot table');
      await tap('chart');
      await page.tap('[data-chart-draw]');
      await inSight('[data-chart]', 'chart');
      assert.match(await studio.status(), /^Chart drawn: bar of count by name/);
      // The keyboard of the phone stays closed after Undo.
      await studio.type('A1', 'x', 'Enter');
      await page.tap('[data-undo-btn]');
      await page.waitForFunction(() => document.activeElement.matches('[data-grid-scroll]'));
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'Beside the table the tools open without moving the page, and the formula bar shows the whole hint',
    async run({ open }) {
      const session = await open({ plainHttp: true, viewport: { width: 1280, height: 800 } }), page = await session.openTool('data-suite'), studio = driver(page);
      await page.waitForSelector('[data-cell-r="0"]');
      assert.deepEqual(await page.evaluate(() => { const field = document.querySelector('[data-formula-bar]'); return [field.placeholder, field.scrollHeight <= field.clientHeight]; }), ['Cell content. Type =SUM(A1:A3) or =B2*1.2 to compute.', true]);
      await studio.load('name,count\n' + Array.from({ length: 500 }, (_, i) => `n${i % 7},${i}\n`).join(''));
      for (const tool of ['sort', 'filter', 'find', 'pivot', 'chart', 'sql', 'select']) {
        await page.click(`[data-data-tool="${tool}"]`);
        assert.deepEqual(await page.evaluate(() => [scrollY, document.activeElement.dataset.dataTool]), [0, tool]);
      }
    },
  },
  {
    tool: 'data-suite',
    name: 'Chart and Pivot begin with the first column of numbers for the values and with another one for their names, until the user chooses',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      const lists = (tool) => page.evaluate((names) => names.map((name) => document.querySelector(`[data-${name}]`).selectedOptions[0].textContent), tool === 'chart' ? ['chart-cat', 'chart-val'] : ['pivot-group', 'pivot-value']);
      const begin = async (csv, columns) => {
        await studio.menu('new-book');
        await page.click('[data-data-tool="select"]');
        await studio.load(csv);
        for (const tool of ['chart', 'pivot']) { await page.click(`[data-data-tool="${tool}"]`); assert.deepEqual(await lists(tool), columns, `${tool} of ${csv}`); }
      };
      await begin('Month,Sales\nJan,12\nFeb,3\n', ['A · Month', 'B · Sales']);
      await page.click('[data-pivot]');
      assert.match(await studio.status(), /^Pivot built: sum of B by A \(2 groups\)/);
      await page.click('[data-data-tool="chart"]');
      await page.click('[data-chart-draw]');
      assert.equal(await studio.status(), 'Chart drawn: bar of Sales by Month.');
      await begin('Year,City,Code,Day,Price,Count\n2020,Rome,007,2024-05-01,1.50,4\n2021,Oslo,008,2024-05-02,n/a,5\n2022,Bern,009,2024-05-03,2.50,6\n', ['A · Year', 'E · Price']);
      await begin('Sales,Month\n12,Jan\n3,Feb\n', ['B · Month', 'A · Sales']);
      await begin('Only\n12\n3\n', ['A · Only', 'A · Only']);
      await begin('Name,City\nAnn,Rome\nBob,Oslo\n', ['A · Name', 'B · City']);
      // Numbers that are typed while the tool is open count too.
      await studio.menu('add-col');
      await page.click('[data-data-tool="chart"]');
      await studio.type('C1', '7');
      assert.deepEqual(await lists('chart'), ['A · Name', 'C · Column C']);
      // What was chosen or drawn stays.
      await begin('Id,Name,Low,High\n1,a,2,3\n2,b,4,5\n', ['A · Id', 'C · Low']);
      await page.click('[data-data-tool="chart"]');
      await page.selectOption('[data-chart-cat]', '1');
      assert.deepEqual(await lists('chart'), ['B · Name', 'C · Low']);
      await page.selectOption('[data-chart-val]', '3');
      await studio.type('A1', '9');
      await page.click('[data-data-tool="sort"]');
      await page.click('[data-data-tool="chart"]');
      await page.click('[data-chart-draw]');
      assert.deepEqual([await lists('chart'), await studio.status()], [['B · Name', 'D · High'], 'Chart drawn: bar of High by Name.']);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'An Excel file is offered although another sheet was opened, a chart drawn or the name typed while it was made, and a file name that is typed counts for it',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('name,count\nb,1\na,2\n', 'one.csv');
      await studio.load('x,y\n1,2\n3,4\n', 'two.csv');
      const during = (act) => page.evaluate((act) => {
        const $ = (selector) => document.querySelector(selector), field = $('[data-export-name]');
        $('[data-export="xlsx"]').click();
        // The file is made in steps, so none of this comes too late.
        if (act.startsWith('name:')) { field.value = act.slice(5); field.dispatchEvent(new Event('input', { bubbles: true })); } else $(act).click();
        return $('[data-export-result] a')?.download;
      }, act);
      const sheets = async () => {
        const bytes = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('[data-export-links] a').href)).arrayBuffer())]), book = new ExcelJS.Workbook();
        await book.xlsx.load(Buffer.from(bytes));
        return book.worksheets.map((sheet) => [sheet.name, sheet.getCell('B2').value]);
      };
      for (const [act, name] of [['name:n', 'n.xlsx'], ['[data-sheet-tab="0"]', 'n.xlsx'], ['[data-chart-draw]', 'n.xlsx'], ['name:last', 'last.xlsx']]) {
        // The link of the file before may still be there.
        await page.evaluate(() => document.querySelectorAll('[data-export-result], [data-export-links]').forEach((place) => place.replaceChildren()));
        assert.equal(await during(act), undefined, act);
        await page.waitForSelector('[data-export-result] a', { timeout: 30000 });
        assert.equal(await studio.status(), 'Export ready: ' + name, act);
        assert.deepEqual([await links(page), await sheets()], [[name, name], [['one', 1], ['two', 2]]], act);
      }
      // It holds all sheets, so it stays when another one is opened, and a chart does not change it either.
      for (const act of ['[data-sheet-tab="1"]', '[data-chart-draw]']) {
        await page.evaluate((act) => document.querySelector(act).click(), act);
        assert.deepEqual(await links(page), ['last.xlsx', 'last.xlsx'], act);
      }
      // What did change is named.
      for (const [act, why] of [['[data-menu-action="add-row"]', 'The table was changed'], ['[data-sheet-close="0"]', 'A sheet was added or closed']]) {
        await during(act);
        await says(page, why + ' while the file was being made. Export it again.');
        assert.deepEqual(await links(page), [], act);
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'When the press on a link ends the typing in a cell, the message says why the file is no longer offered',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('name,count\nb,1\na,2\n');
      const press = async () => {
        const { x, y, width, height } = await page.locator('[data-export-result] a').boundingBox();
        await page.mouse.click(x + width / 2, y + height / 2);
      };
      for (const [place, message] of [['[data-cell-r="0"][data-cell-c="0"]', 'The table was changed. Export it again.'], ['[data-header="1"]', 'The table was changed. Export it again.'], ['[data-formula-bar]', 'The table was changed. Export it again.']]) {
        await studio.menu('exp:csv');
        await says(page, 'Export ready: data-studio.csv');
        await page.click(place);
        await page.keyboard.press('End');
        await page.keyboard.type('5');
        await press();
        assert.deepEqual([await links(page), await studio.status()], [[], message], place);
      }
      assert.deepEqual([await studio.heads(), await studio.grid()], [['name', 'count5'], [['b55', '1'], ['a', '2']]]);
      // A change with a message of its own keeps it.
      await studio.menu('exp:csv');
      await says(page, 'Export ready');
      await studio.menu('add-row');
      assert.deepEqual([await links(page), await studio.status()], [[], 'Row added.']);
      await studio.menu('exp:csv');
      await says(page, 'Export ready');
      await page.evaluate(() => { const field = document.querySelector('[data-export-name]'); field.value = 'list'; field.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.deepEqual([await links(page), await studio.status()], [[], 'The file name was changed. Export it again.']);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The picture of a chart shows the table as it is now, also when its columns have moved',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('id,name,count\n1,b,1\n2,a,2\n');
      await studio.menu('tool:chart');
      await page.selectOption('[data-chart-cat]', '1');
      await page.selectOption('[data-chart-val]', '2');
      await page.fill('[data-chart-title]', 'Stock');
      await page.click('[data-chart-draw]');
      const shown = () => page.locator('[data-chart]').getAttribute('aria-label');
      const picture = async (message) => {
        await page.click('[data-chart-png]');
        await says(page, message);
        return page.evaluate(async () => {
          const link = document.querySelector('[data-export-result] a'), chart = document.querySelector('[data-chart]');
          if (!link) return null;
          const image = await createImageBitmap(await (await fetch(link.href)).blob()), copy = new OffscreenCanvas(image.width, image.height).getContext('2d');
          copy.drawImage(image, 0, 0);
          const [a, b] = [copy, chart.getContext('2d')].map((context) => context.getImageData(0, 0, chart.width, chart.height).data);
          return a.every((value, i) => Math.abs(value - b[i]) < 3);
        });
      };
      const drawnAgain = 'Chart PNG ready. The chart was drawn again, because the table was changed.';
      assert.equal(await picture('Chart PNG ready.'), true);
      assert.equal(await studio.status(), 'Chart PNG ready.');
      const before = await page.evaluate(() => document.querySelector('[data-chart]').toDataURL());
      // The settings beside the chart that nobody has drawn with yet do not count.
      await page.fill('[data-chart-title]', 'Other');
      await studio.type('C1', '90');
      assert.deepEqual([await links(page), await studio.status()], [[], 'The table was changed. Press “Download chart PNG” again.']);
      assert.equal(await picture(drawnAgain), true);
      assert.equal(await shown(), 'Chart: Stock, bar of count by name. b 90, a 2');
      assert.notEqual(await page.evaluate(() => document.querySelector('[data-chart]').toDataURL()), before);
      await studio.cell('A1').click();
      await studio.menu('del-col');
      await studio.type('B2', 'none');
      assert.equal(await picture(drawnAgain + ' 1 row has no number there and is left out.'), true);
      assert.equal(await shown(), 'Chart: Stock, bar of count by name. b 90');
      // Without its columns there is no such chart.
      await studio.cell('B1').click();
      await studio.menu('del-col');
      assert.equal(await picture('The columns of this chart were renamed or taken out of the table. Choose them again and press “Draw chart”.'), null);
      await page.click('[data-undo-btn]');
      assert.equal(await picture('Chart PNG ready.'), true);
      assert.equal(await studio.status(), 'Chart PNG ready.');
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    timeout: 300000,
    name: 'A table with more than 200 columns and 20 million cells is exported as Markdown, and one that no browser can write is refused at once',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      const load = async (columns, rows) => {
        await upload(page, `wide${columns}.csv`, Array.from({ length: columns }, (_, i) => 'h' + i).join() + '\n' + '1,2\n'.repeat(rows));
        await says(page, `Loaded wide${columns}.csv`, 60000);
      };
      await load(2000, 10100);
      await studio.menu('exp:md');
      await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 200000 });
      assert.equal(await studio.status(), 'Export ready: data-studio.md');
      const [size, end] = await page.evaluate(async () => { const file = await (await fetch(document.querySelector('[data-export-links] a').href)).blob(); return [file.size, await file.slice(-20).text()]; });
      const head = Array.from({ length: 2000 }, (_, i) => 'h' + i), line = (cells) => ('| ' + cells.join(' | ') + ' |').length;
      assert.equal(size, line(head) + 1 + line(head.map(() => '---')) + 10100 * (1 + line(head.map((_, i) => '12'[i] ?? ''))));
      assert.equal(end, ' |  |  |  |  |  |  |');
      await load(10000, 20000);
      for (const kind of ['md', 'json', 'html']) {
        await studio.menu('exp:' + kind);
        await says(page, 'Export failed.', 60000);
        assert.equal(await studio.status(), 'Export failed. The file would be longer than the browser allows. This format writes the empty cells too. Use CSV or Excel, or remove empty columns with “Trim and drop empty” first.');
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'duckdb-explorer',
    name: 'Objects keep the order of their keys, and a key that a JSON file has twice is named',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true });
      const files = { name: 'r.json', mimeType: 'application/json', buffer: Buffer.from('[{"a":1,"a":2,"in":{"b":1,"2024":2,"2023":3}},{"a":3,"in":null}]') };
      const { table, note } = await runTool('duckdb-explorer', { files, query: `SELECT *, MAP {'b': 1, '2024': 2, '2023': 3} AS m FROM data` }, { timeout: 60000 });
      assert.deepEqual(table.map((row) => row.join('|')), ['2|{"b":1,"2024":2,"2023":3}|{"b":1,"2024":2,"2023":3}', '3||{"b":1,"2024":2,"2023":3}']);
      assert.match(note, /r\.json: This key appears more than once in the same object: \[\]\.a\. Only the last value was kept\./);
    },
  },
];
