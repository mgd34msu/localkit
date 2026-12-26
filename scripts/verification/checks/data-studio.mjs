// Data Studio: sheets whose rows end before the last column, together with formulas, clean-ups and decimal commas.
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { onMac } from '../other-browsers.mjs';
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
      await load(10000, 40000);
      for (const kind of ['md', 'json', 'html']) {
        await studio.menu('exp:' + kind);
        await says(page, 'Export failed.', 60000);
        assert.equal(await studio.status(), 'Export failed. The file would be longer than the browser allows. This format writes the empty cells too. Use CSV or Excel, or remove empty columns with “Trim and drop empty” first.');
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'Close pivot leaves a long table at the place it was scrolled to, and the table gets the focus also when the filter hides every row',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('name,count\n' + Array.from({ length: 3000 }, (_, i) => `n${i % 7},${i}\n`).join(''));
      const place = () => page.evaluate(() => { const box = document.querySelector('[data-grid-scroll]'), { x, y } = box.getBoundingClientRect(); return [Math.round(box.scrollTop), document.elementFromPoint(x + 90, y + 60)?.getAttribute('aria-label')]; });
      const settled = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      const focused = () => page.evaluate(() => document.activeElement.matches('[data-grid-scroll]') ? 'table' : document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName);
      await page.click('[data-data-tool="pivot"]');
      for (const press of ['mouse', 'keyboard']) {
        await page.click('[data-pivot]');
        await page.evaluate(() => { document.querySelector('[data-grid-scroll]').scrollTop = 50000; });
        await settled();
        const button = page.locator('[data-pivot-close]');
        await button.focus();
        const before = await place();
        assert.ok(before[0] === 50000 && /^Cell A1[45]\d\d$/.test(before[1]), before.join());
        if (press === 'mouse') await button.click(); else await page.keyboard.press('Enter');
        await settled();
        assert.deepEqual([await place(), await focused()], [before, 'table'], press);
      }
      // A selected cell that can be seen gets the focus itself.
      await studio.cell('B1545').click();
      const before = await place();
      await page.click('[data-pivot]');
      await page.evaluate(() => { scrollTo(0, 0); document.querySelector('[data-pivot-close]').click(); });
      assert.deepEqual([await place(), await focused()], [before, 'Cell B1545']);
      // No row is left to go to.
      await page.click('[data-pivot]');
      await studio.filter('zzz');
      assert.equal(await studio.status(), '0 rows match "zzz".');
      await page.focus('[data-pivot-close]');
      await page.keyboard.press('Enter');
      assert.equal(await focused(), 'table');
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A column that was chosen for a chart, a pivot table, sorting or the filter stays chosen when it is renamed, when another one goes, and after Undo',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), table = 'Id,Name,Low,High\n1,a,2,3\n2,b,4,5\n';
      const lists = (...names) => page.evaluate((names) => names.map((name) => document.querySelector(`[data-${name}]`).selectedOptions[0].textContent), names);
      const choose = (name, column) => page.selectOption(`[data-${name}]`, String(column));
      const rename = async (c, name) => { await page.fill(`[data-header="${c}"]`, name); await page.press(`[data-header="${c}"]`, 'Tab'); };
      const drop = async (cell) => { await studio.cell(cell).click(); await studio.menu('del-col'); };
      await studio.load(table);
      await page.click('[data-data-tool="sort"]');
      await choose('sort-col', 2);
      await page.click('[data-data-tool="filter"]');
      await choose('filter-col', 1);
      await page.click('[data-data-tool="chart"]');
      await choose('chart-cat', 1);
      await choose('chart-val', 3);
      const all = ['chart-cat', 'chart-val', 'sort-col', 'filter-col'];
      await rename(3, 'Max');
      await page.click('[data-chart-draw]');
      assert.equal(await studio.status(), 'Chart drawn: bar of Max by Name.');
      await drop('A1');
      assert.deepEqual(await lists(...all), ['A · Name', 'C · Max', 'B · Low', 'A · Name']);
      // Without the chosen column the lists begin as they do in a new table, and with it they are as before.
      await drop('C1');
      assert.deepEqual(await lists(...all), ['A · Name', 'B · Low', 'B · Low', 'A · Name']);
      await page.click('[data-undo-btn]');
      await page.click('[data-undo-btn]');
      assert.deepEqual(await lists(...all), ['B · Name', 'D · Max', 'C · Low', 'B · Name']);
      await page.click('[data-data-tool="pivot"]');
      await choose('pivot-group', 1);
      await choose('pivot-value', 3);
      await page.click('[data-pivot]');
      await page.click('[data-pivot-load]');
      assert.deepEqual(await studio.heads(), ['Name', 'sum(Max)']);
      await page.click('[data-undo-btn]');
      assert.deepEqual(await lists('pivot-group', 'pivot-value', ...all), ['B · Name', 'D · Max', 'B · Name', 'D · Max', 'C · Low', 'B · Name']);
      // A sheet with the same columns takes the choice over, and the first one keeps its own. A new workbook begins again.
      await studio.load('Id,Name,Low,Max\n7,c,8,9\n', 'next.csv');
      assert.deepEqual(await lists('chart-cat', 'chart-val'), ['B · Name', 'D · Max']);
      await page.click('[data-data-tool="chart"]');
      await choose('chart-val', 2);
      await page.click('[data-sheet-tab="0"]');
      assert.deepEqual(await lists('chart-cat', 'chart-val'), ['B · Name', 'D · Max']);
      assert.deepEqual(await lists('filter-col'), ['B · Name']);
      await page.click('[data-sheet-tab="1"]');
      await page.click('[data-data-tool="filter"]');
      await choose('filter-col', -1);
      await page.click('[data-sheet-tab="0"]');
      await page.click('[data-sheet-tab="1"]');
      assert.deepEqual(await lists('chart-val', 'filter-col'), ['C · Low', 'Any column']);
      await studio.menu('new-book');
      await studio.load(table);
      await page.click('[data-data-tool="chart"]');
      assert.deepEqual(await lists('sort-col', 'filter-col', 'chart-cat', 'chart-val'), ['A · Id', 'Any column', 'A · Id', 'C · Low']);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The picture of a chart is made again from columns whose names are there twice, are empty or have changed, and only an unclear one is refused',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      const draw = async (csv, values) => {
        await studio.menu('new-book');
        await studio.load(csv);
        await page.click('[data-data-tool="chart"]');
        await page.selectOption('[data-chart-cat]', '0');
        await page.selectOption('[data-chart-val]', String(values));
        await page.click('[data-chart-draw]');
      };
      const picture = async () => { await page.click('[data-chart-png]'); await says(page, 'Chart PNG ready.'); assert.deepEqual(await links(page), ['chart.png', 'chart.png']); return page.locator('[data-chart]').getAttribute('aria-label'); };
      await draw('day,value,value\nMo,1,5\nDi,2,6\n', 1);
      await studio.menu('add-col');
      assert.equal(await picture(), 'Chart: bar of value by day. Mo 1, Di 2');
      await studio.cell('B1').click();
      await studio.menu('del-col');
      await page.click('[data-chart-png]');
      assert.equal(await studio.status(), 'The columns of this chart were renamed or taken out of the table. Choose them again and press “Draw chart”.');
      await draw('day,value,value\nMo,1,5\nDi,2,6\n', 2);
      await studio.cell('B1').click();
      await studio.menu('del-col');
      assert.equal(await picture(), 'Chart: bar of value by day. Mo 5, Di 6');
      await draw('day,,\nMo,1,5\nDi,2,6\n', 1);
      await studio.type('B1', '9');
      await page.fill('[data-header="0"]', 'Tag');
      await page.press('[data-header="0"]', 'Tab');
      assert.equal(await picture(), 'Chart: bar of  by Tag. Mo 9, Di 2');
      // What is pasted over the headers renames the columns.
      await draw('day,n,value\nMo,1,5\nDi,2,6\n', 2);
      await studio.cell('A1').click();
      await page.evaluate((text) => { const field = document.createElement('textarea'); field.id = 'other-program'; field.value = text; document.body.append(field); field.select(); }, 'Tag\tzahl\tsumme\nMi\t3\t7\n');
      await page.keyboard.press('Control+c');
      await page.evaluate(() => document.querySelector('#other-program').remove());
      await page.click('[data-header="0"]');
      await page.keyboard.press('Control+v');
      assert.equal(await picture(), 'Chart: bar of summe by Tag. Mi 7, Di 6');
      // A pivot table in the place of the sheet: one column is found by its name, two with the same name are unclear.
      for (const [csv, column, group] of [['n,g,v\nx,5,1\ny,6,2\n', 1, 1], ['n,sum(v),v\nx,5,1\ny,6,2\n', 1, 1]]) {
        await draw(csv, column);
        await page.selectOption('[data-chart-cat]', String(column));
        await page.click('[data-chart-draw]');
        await page.click('[data-data-tool="pivot"]');
        await page.selectOption('[data-pivot-group]', String(group));
        await page.selectOption('[data-pivot-value]', '2');
        await page.click('[data-pivot]');
        await page.click('[data-pivot-load]');
        if (csv.startsWith('n,g')) { assert.equal(await picture(), 'Chart: bar of g by g. 5 5, 6 6'); continue; }
        await page.click('[data-chart-png]');
        assert.equal(await studio.status(), 'More than one column is called "sum(v)", so it is not clear which one belongs to this chart. Choose it again and press “Draw chart”.');
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A key that a JSON file has twice in an object is named when Data Studio opens it',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      for (const [name, text, note] of [
        ['r.json', '[{"a":1,"a":2},{"a":3}]', ' This key appears more than once in the same object: [].a. Only the last value was kept.'],
        ['r.jsonl', '{"a":1,"b":1,"a":2,"b":2}\n{"a":3,"b":4}\n', ' These keys appear more than once in the same object: a, b. Only the last value of each was kept.'],
        ['once.json', '[{"a":1},{"a":3}]', ''],
      ]) {
        await upload(page, name, text);
        await says(page, 'Loaded ' + name);
        const status = await studio.status();
        assert.ok(status.startsWith(`Loaded ${name} — 2 rows × ${name === 'r.jsonl' ? '2 columns' : '1 column'}.${note}`), status);
        if (!note) assert.doesNotMatch(status, /more than once/);
      }
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The tabs of the dialog for a new sheet say which one is open',
    async run({ open }) {
      const { page, errors } = await enter(open);
      await page.click('[data-sheet-add]');
      const tabs = () => page.evaluate(() => [...document.querySelectorAll('[data-create-tab]')].map((tab) => [tab.textContent, tab.getAttribute('aria-selected'), tab.hasAttribute('aria-pressed'), getComputedStyle(tab).borderBottomColor !== 'rgba(0, 0, 0, 0)']));
      assert.deepEqual(await tabs(), [['Templates', 'true', false, true], ['Blank sheet', 'false', false, false]]);
      await page.getByRole('tab', { name: 'Blank sheet', selected: false }).click();
      assert.deepEqual(await tabs(), [['Templates', 'false', false, false], ['Blank sheet', 'true', false, true]]);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The columns keep their width in every part of a long table, and the wheel takes the table away from the cell with the focus',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), count = 12000;
      const turn = async () => {
        const box = await page.locator('[data-grid-scroll]').boundingBox(), seen = [];
        const state = () => page.evaluate(() => { const table = document.querySelector('[data-grid-scroll]'); return { top: table.scrollTop, numbers: table.querySelector('thead th').offsetWidth, field: document.activeElement.offsetWidth }; });
        await page.mouse.move(box.x + 200, box.y + 200);
        for (let i = 0; i < 8; i++) {
          const before = i ? seen.at(-1).top : 0;
          await page.mouse.wheel(0, 700);
          await page.waitForFunction((before) => document.querySelector('[data-grid-scroll]').scrollTop > before + 300, before, { timeout: 15000 });
          await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
          seen.push(await state());
        }
        await studio.scrollTo(.9);
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
        seen.push(await state());
        assert.ok(seen.at(-1).top > 200000, JSON.stringify(seen));
        assert.deepEqual([new Set(seen.map(({ numbers }) => numbers)).size, new Set(seen.map(({ field }) => field)).size], [1, 1], JSON.stringify(seen));
      };
      for (const table of ['n,v\n' + Array.from({ length: count }, (_, i) => i % 90 === 60 ? '"a\nb",x' : `${i + 1},x`).join('\n'), 'a,b,c,d,e,f,g,h,i\n' + Array.from({ length: count }, (_, i) => Array.from({ length: 9 }, (_, c) => i * c).join()).join('\n')]) {
        await studio.menu('new-book');
        await studio.load(table);
        await studio.cell('A4').click();
        await turn();
      }
      // The number that keeps the room is not shown and not read out.
      assert.deepEqual(await page.locator('.grid-numbers').evaluate((node) => [node.textContent, getComputedStyle(node).visibility, node.getAttribute('aria-hidden')]), [String(count), 'hidden', 'true']);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    timeout: 300000,
    name: 'Whether a table is too long for a text is decided by the browser that is running',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), columns = 1000, rows = 62000;
      await upload(page, 'wide.csv', Array.from({ length: columns }, (_, i) => 'h' + i).join() + '\n' + '1,2\n'.repeat(rows));
      await says(page, 'Loaded wide.csv', 60000);
      // The file has 558,694,978 bytes, as in version 1.1.0: more than a text of Chromium holds, and less than one of Firefox or Safari.
      const isEnough = await page.evaluate(() => { try { let text = 'a'.repeat(1024); while (text.length < 2 ** 29) text += text; return true; } catch { return false; } });
      // Playwright's WebKit on a Mac cannot fetch the address of such a large file, which Safari can.
      await page.evaluate(() => { const { createObjectURL } = URL; URL.createObjectURL = (file) => { window.exported = file; return createObjectURL.call(URL, file); }; });
      await studio.menu('exp:html');
      await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 200000 });
      if (!isEnough) assert.match(await studio.status(), /^Export failed\. The file would be longer than the browser allows\./);
      else {
        assert.equal(await studio.status(), 'Export ready: data-studio.html');
        const [size, end] = await page.evaluate(async () => [window.exported.size, await window.exported.slice(-32).text()]);
        assert.ok(size > 558e6 && size < 559e6, String(size));
        assert.ok(end.endsWith('<td></td></tr></tbody></table>'), end);
      }
      assert.deepEqual(errors().filter((line) => !onMac || !/^pageerror: \S+\/[-0-9a-f]{36}\.$/.test(line)), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A long table, which is exported in parts, has every row once, and an empty cell is written the same in all of them',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), count = 1001; // two parts and one row
      const cells = (r) => r === 900 ? ['1.5', 'late', '', 'a|b'] : [String(r), '', r % 2 ? 'true' : '', ''];
      const rows = Array.from({ length: count }, (_, r) => cells(r));
      await studio.load(['n,t,e,x', ...rows.map((row) => row.join())].join('\n'));
      assert.deepEqual(JSON.parse(await studio.text('json')), rows.map(([n, t, e, x]) => ({ n: Number(n), t, e: e ? true : null, x })));
      const line = (row) => `| ${row.join(' | ')} |`;
      assert.equal(await studio.text('md'), ['| n | t | e | x |', '| --- | --- | --- | --- |', ...rows.map((row) => line(row.map((cell) => cell.replace('|', '\\|'))))].join('\n'));
      const html = await studio.text('html');
      assert.equal(html.slice(html.indexOf('<tbody>')), `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      await studio.menu('new-book');
      await studio.load('only\n5\n');
      assert.deepEqual([JSON.parse(await studio.text('json')), await studio.text('md')], [[{ only: 5 }], '| only |\n| --- |\n| 5 |']);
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
  {
    tool: 'data-suite',
    name: 'Enter in the field Find leaves the table as it is, and in Replace it replaces',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('item,qty\nPencil,10\nBook,20\n');
      await page.click('[data-data-tool="find"]');
      await page.fill('[data-find-text]', '0');
      await page.press('[data-find-text]', 'Enter');
      assert.deepEqual([await studio.grid(), await page.isDisabled('[data-undo-btn]')], [[['Pencil', '10'], ['Book', '20']], true]);
      await page.fill('[data-replace-text]', '5');
      await page.press('[data-replace-text]', 'Enter');
      assert.deepEqual([await studio.grid(), await studio.status()], [[['Pencil', '15'], ['Book', '25']], 'Replaced 2 occurrences.']);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'Calculated cells of an Excel file keep their number format when rows and columns move, after Undo, after a reload and in the next Excel file, and an empty result is no missing one',
    async run({ open }) {
      const { page, studio, errors } = await enter(open), book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Order');
      sheet.addRow(['Item', 'Note', 'Price', 'Total', 'Share', 'Hint']);
      for (const [r, item, price] of [[2, 'c', 1.5], [3, 'a', 1200], [4, 'b', 20]]) {
        sheet.addRow([item, 'n' + r, price, { formula: `C${r}*3`, result: price * 3 }, { formula: `C${r}/100`, result: price / 100 }, { formula: `IF(C${r}>5,"","small")`, result: price > 5 ? '' : 'small' }]);
        sheet.getCell('C' + r).numFmt = '$#,##0.00';
        sheet.getCell('D' + r).numFmt = r === 4 ? '0.00' : '$#,##0.00';
        sheet.getCell('E' + r).numFmt = '0.0%';
      }
      await upload(page, 'order.xlsx', await book.xlsx.writeBuffer());
      await says(page, 'Loaded order.xlsx');
      assert.equal(await studio.status(), 'Loaded order.xlsx — 1 sheet. 3 formulas became fixed values, because Data Studio cannot calculate them like the file.');
      const c = ['c', 'n2', '$1.50', '$4.50', '1.5%', 'small'], a = ['a', 'n3', '$1,200.00', '$3,600.00', '1200.0%', ''], b = ['b', 'n4', '$20.00', '60.00', '20.0%', ''];
      assert.deepEqual(await studio.grid(), [c, a, b]);
      await page.click('[data-sort-head="0"]');
      assert.deepEqual(await studio.grid(), [a, b, c]);
      await studio.cell('B1').click();
      await studio.menu('del-col');
      const without = (row) => row.filter((_, i) => i !== 1);
      assert.deepEqual(await studio.grid(), [a, b, c].map(without));
      const own = await workbook(await studio.bytes('xlsx'));
      assert.deepEqual(['C2', 'C3', 'C4', 'D4'].map((name) => [own.getCell(name).formula, own.getCell(name).result, own.getCell(name).numFmt]), [['B2*3', 3600, '$#,##0.00'], ['B3*3', 60, '0.00'], ['B4*3', 4.5, '$#,##0.00'], ['B4/100', .015, '0.0%']]);
      // Files for programs hold the plain number, and a table to look at shows the cells.
      assert.deepEqual(JSON.parse(await studio.text('json')).map(({ Total, Share }) => [Total, Share]), [[3600, 12], [60, .2], [4.5, .015]]);
      assert.match(await studio.text('md'), /\| c \| \$1\.50 \| \$4\.50 \| 1\.5% \| small \|/);
      // Another formula keeps the format, and a cell that was emptied has none any more.
      assert.equal(await studio.formula('C1', '=B1*2'), '$2,400.00');
      await studio.type('C2', '7');
      assert.equal(await studio.formula('C2', '=B2*2'), '40');
      for (let i = 0; i < 5; i++) await page.click('[data-undo-btn]');
      assert.deepEqual(await studio.grid(), [c, a, b]);
      await page.click('[data-redo-btn]');
      const sorted = await studio.grid();
      assert.deepEqual(sorted, [a, b, c]);
      await page.waitForFunction(() => /\$#,##0\.00/.test(localStorage['localkit:autosave-data'] ?? ''), null, { timeout: 30000 });
      await page.reload();
      await page.waitForFunction(() => document.querySelector('[data-cell-r="0"][data-cell-c="0"]')?.value === 'a', null, { timeout: 30000 });
      assert.deepEqual(await studio.grid(), sorted);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'Dates with German names of months are sorted by date',
    async run({ open }) {
      const { page, studio, errors } = await enter(open);
      await studio.load('d,x\n5 Juni 2024,1\n3 März 2024,2\n1 April 2024,3\n24. Dezember 2023,4\n');
      await page.click('[data-sort-head="0"]');
      assert.deepEqual((await studio.grid()).map(([date]) => date), ['24. Dezember 2023', '3 März 2024', '1 April 2024', '5 Juni 2024']);
      assert.match(await studio.stats(), /Dates and times: 4 · 24\. Dezember 2023 to 5 Juni 2024/);
      assert.deepEqual(errors(), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A mistake in the second statement of a query is named with its line in the whole query',
    async run({ open }) {
      const { page, studio } = await enter(open);
      await studio.load('a,b\n1,2\n');
      await page.click('[data-data-tool="sql"]');
      await page.fill('[data-sql]', 'SELECT a\nFROM data;\nSELECT b\nFRM data');
      await page.click('[data-sql-run]');
      await says(page, 'SQL failed', 60000);
      assert.match(await page.locator('[data-sql-out]').textContent(), /LINE 4: FRM data/);
    },
  },
  {
    tool: 'duckdb-explorer',
    name: 'A mistake in the second statement is named with its line in the whole query',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true });
      const files = { name: 'n.csv', mimeType: 'text/csv', buffer: Buffer.from('a\n1\n2\n') };
      const answer = await runTool('duckdb-explorer', { files, query: 'CREATE TABLE t AS\nSELECT * FROM data;\nSELECT a\nFROM t\nWHER a > 1;' }, { timeout: 60000 }).catch((error) => ({ error: error.message }));
      assert.match(JSON.stringify(answer), /LINE 5: WHER a > 1/);
    },
  },
];
