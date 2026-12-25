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
      const links = () => page.evaluate(() => [...document.querySelectorAll('[data-export-result] a, [data-export-links] a')].map((link) => link.download));
      const goes = async (make, name, change, what) => {
        await studio.menu(make);
        await page.waitForSelector('[data-export-result] a');
        assert.deepEqual(await links(), [name, name], `before ${what}`);
        await change();
        assert.deepEqual(await links(), [], `after ${what}`);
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
      assert.deepEqual(await links(), []);
      assert.match((await workbook(await studio.bytes('xlsx'))).getCell('A2').value, /b/);
      assert.deepEqual(errors(), []);
    },
  },
];
