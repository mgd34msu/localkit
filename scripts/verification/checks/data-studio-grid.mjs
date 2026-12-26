// Checks of the grid, the formulas and the undo steps of Data Studio, done with the mouse and the keyboard.
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { columnIndex } from '../../../src/shared/formulas.js';
import { onMac } from '../other-browsers.mjs';

export const checks = [];
const file = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const check = (name, csv, test, { timeout, ...options } = {}) => checks.push({ tool: 'data-suite', name, timeout, run: async ({ open }) => {
  const page = await (await open({ plainHttp: true, ...options })).openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  const studio = driver(page);
  if (csv !== null) await studio.load(csv);
  await test(studio, page);
} });

export function driver(page) {
  const place = name => { const [, column, row] = /^([A-Z]+)(\d+)$/.exec(name); return `[data-cell-r="${row - 1}"][data-cell-c="${columnIndex(column)}"]`; };
  const cell = name => page.locator(place(name));
  const status = () => page.locator('#tool-widget [role=status]:not(.dialog-status)').textContent();
  const self = {
    cell, status,
    async load(text, name = 'table.csv') {
      await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
      await page.locator('[data-open]').setInputFiles(file(name, text));
      await page.waitForFunction(name => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded ' + name), name);
    },
    // The result in a cell. A number that has no room there is shown with fewer digits, and its title has them all.
    shown: name => cell(name).evaluate(input => Number(input.title) ? input.title : input.value),
    // Leaves so little room for the table that every column has its smallest width.
    narrow: () => page.evaluate(() => { document.querySelector('[data-grid-scroll]').style.width = '180px'; dispatchEvent(new Event('resize')); }),
    // The cells on the page, up to 12 rows.
    grid: () => page.evaluate(() => [...document.querySelectorAll('[data-grid-body] tr')].map(line => [...line.querySelectorAll('input')].map(input => input.value)).filter(line => line.length).slice(0, 12)),
    heads: () => page.evaluate(() => [...document.querySelectorAll('[data-header]')].map(field => field.value)),
    async type(name, text, key = 'Tab') { await cell(name).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(text); await page.keyboard.press(key); },
    async bar(name, text, key = 'Enter') { await cell(name).click(); await page.locator('[data-formula-bar]').fill(text); if (key) await page.keyboard.press(key); },
    // The result of a formula, which is typed into a cell with the formula bar.
    async formula(name, text) { await self.bar(name, text); return self.shown(name); },
    barText: () => page.locator('[data-formula-bar]').inputValue(),
    label: () => page.locator('[data-selected-cell]').textContent(),
    focused: () => page.evaluate(() => document.activeElement.getAttribute('aria-label')),
    menu: action => page.evaluate(action => document.querySelector(`[data-menu-action="${action}"]`).click(), action),
    stats: () => page.locator('[data-stats-panel]').innerText(),
    async bytes(kind) {
      await page.evaluate(kind => { document.querySelector('[data-export-links]').textContent = ''; document.querySelector(`[data-export="${kind}"]`).click(); }, kind);
      await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent));
      assert.match(await status(), /^Export ready/);
      return Buffer.from(await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('[data-export-links] a').href)).arrayBuffer())]));
    },
    text: async kind => (await self.bytes(kind)).toString(),
    async sheet(template) { await page.click('[data-sheet-add]'); await page.click(`[data-template-preset="${template}"]`); await page.click('[data-create-go]'); },
    async filter(text) { await page.click('[data-data-tool="filter"]'); await page.fill('[data-filter-text]', text); await page.click('[data-filter]'); },
    // Firefox brings the text cursor into view a frame after a key, and whoever scrolls in the same frame is taken back.
    drawn: () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))),
    scrollTo: async share => { await self.drawn(); return page.evaluate(share => { const box = document.querySelector('[data-grid-scroll]'); box.scrollTop = box.scrollHeight * share; }, share); },
    // Whether a cell is completely visible in the grid, below its header. On a slow computer Firefox brings it there a moment later.
    inView: async name => (await self.drawn(), page.waitForFunction(selector => {
      const cell = document.querySelector(selector)?.getBoundingClientRect(), box = document.querySelector('[data-grid-scroll]').getBoundingClientRect(), head = document.querySelector('[data-grid-head]').getBoundingClientRect();
      return Boolean(cell) && cell.top >= head.bottom - 1 && cell.bottom <= box.bottom + 1;
    }, place(name), { timeout: 5000 }).then(() => true, () => false)),
  };
  return self;
}
const lines = (count, line, head = 'n') => [head, ...Array.from({ length: count }, (_, i) => line(i + 1))].join('\n') + '\n';

// ---- Undo
check('LK-060 Undo goes back to the sheet that was changed', 'name\nalpha\nbeta\n', async (studio, page) => {
  await studio.type('A1', 'EDITED');
  await studio.sheet('contacts');
  const contacts = [await studio.heads(), await studio.grid()];
  await page.click('[data-sheet-tab="0"]');
  await studio.type('A2', 'SECOND');
  await page.click('[data-sheet-tab="1"]');
  await page.click('[data-undo-btn]');
  assert.equal(await page.locator('[data-sheet-tab][aria-selected=true]').getAttribute('data-sheet-tab'), '0');
  assert.deepEqual([await studio.heads(), await studio.grid(), await studio.label()], [['name'], [['EDITED'], ['beta']], 'A2']);
  await page.click('[data-sheet-tab="1"]');
  assert.deepEqual([await studio.heads(), await studio.grid()], contacts);
  await page.click('[data-redo-btn]');
  assert.deepEqual([await studio.heads(), await studio.grid(), await studio.label()], [['name'], [['EDITED'], ['SECOND']], 'A2']);
  await page.click('[data-sheet-tab="1"]');
  assert.deepEqual([await studio.heads(), await studio.grid()], contacts);
});
check('LK-060 Undo brings back a closed, a renamed and a new sheet', 'name\nalpha\nbeta\n', async (studio, page) => {
  const tabs = () => page.evaluate(() => [...document.querySelectorAll('[data-sheet-tab]')].map(tab => tab.textContent.replace('×', '')));
  const [first] = await tabs();
  await studio.type('A2', 'kept');
  await studio.sheet('contacts');
  const [, second] = await tabs();
  await page.fill('[data-sheet-name]', 'People');
  await page.click('[data-sheet-rename]');
  await page.click('[data-sheet-close="0"]');
  assert.deepEqual(await tabs(), ['People']);
  await page.click('[data-undo-btn]');
  assert.deepEqual(await tabs(), [first, 'People']);
  await page.click('[data-sheet-tab="0"]');
  assert.deepEqual(await studio.grid(), [['alpha'], ['kept']]);
  await page.click('[data-undo-btn]');
  assert.deepEqual(await tabs(), [first, second]);
  await page.click('[data-undo-btn]');
  assert.deepEqual([await tabs(), await studio.grid()], [[first], [['alpha'], ['kept']]]);
  await page.click('[data-undo-btn]');
  assert.deepEqual(await studio.grid(), [['alpha'], ['beta']]);
  for (let i = 0; i < 4; i++) await page.click('[data-redo-btn]');
  assert.deepEqual([await tabs(), (await studio.heads()).length > 1], [['People'], true]);
});
check('LK-060 Undo and Redo show the cell of the change, also far down', lines(2000, i => 'r' + i), async (studio, page) => {
  await studio.type('A3', 'top', 'Enter');
  await page.keyboard.press('Control+End');
  await studio.type('A1990', 'end', 'Enter');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await studio.focused(), await studio.shown('A1990'), await studio.inView('A1990')], ['Cell A1990', 'r1990', true]);
  await page.keyboard.press('Control+z');
  assert.deepEqual([await studio.focused(), await studio.shown('A3'), await studio.inView('A3')], ['Cell A3', 'r3', true]);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual([await studio.focused(), await studio.shown('A1990'), await studio.inView('A1990')], ['Cell A1990', 'end', true]);
});
check('LK-380 Ctrl+Z and Ctrl+Y work while a cell has the focus', 'n,m\nb,1\na,2\n', async (studio, page) => {
  await studio.menu('sort:asc');
  assert.deepEqual(await studio.grid(), [['a', '2'], ['b', '1']]);
  await studio.cell('B1').click();
  await page.keyboard.press('Control+z');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['b', '1'], ['a', '2']], 'Undone.']);
  await page.keyboard.press('Control+y');
  assert.deepEqual([await studio.grid(), await studio.status()], [[['a', '2'], ['b', '1']], 'Redone.']);
  await studio.bar('A1', '777');
  await page.keyboard.press('Control+z');
  assert.equal(await studio.shown('A1'), 'a');
  // What is being typed is still undone by the browser itself.
  await studio.cell('B2').click();
  await page.keyboard.press('End');
  await page.keyboard.type('5');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await studio.shown('B2'), await studio.shown('A1')], ['1', 'a']);
  await page.locator('[data-header="1"]').fill('amount');
  await page.keyboard.press('Tab');
  await page.locator('[data-header="0"]').focus();
  await page.keyboard.press('Control+z');
  assert.deepEqual(await studio.heads(), ['n', 'm']);
  // Another text field keeps its own undo.
  await page.click('[data-data-tool="filter"]');
  await page.locator('[data-filter-text]').click();
  await page.keyboard.type('x');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await page.locator('[data-filter-text]').inputValue(), await studio.grid()], ['', [['a', '2'], ['b', '1']]]);
});

// ---- Formulas
check('LK-061 formulas that use the cell above twice are quick', 'v\n100\n' + Array.from({ length: 200 }, (_, i) => `=A${i + 1}+A${i + 1}*0.05`).join('\n'), async (studio) => {
  // Twice the time for every row would take longer than the age of the universe.
  await studio.bar('A1', '200');
  assert.ok(Math.abs(await studio.shown('A19') / (200 * 1.05 ** 18) - 1) < 1e-12);
  await studio.scrollTo(1);
  assert.ok(Math.abs(await studio.shown('A201') / (200 * 1.05 ** 200) - 1) < 1e-12);
}, { timeout: 60000 });
check('LK-062 formula results keep their digits on screen, in other formulas and in files', 'a,b,c\n1,=1/30000,=B1*30000\n123456789012345,=A2,=1/3\n0.00004,=A3,=C2*3000\n', async (studio, page) => {
  for (const [name, expected] of [['B1', '0.0000333333333333333'], ['C1', '1'], ['B2', '123456789012345'], ['C2', '0.333333333333333'], ['B3', '0.00004'], ['C3', '1000']]) assert.equal(await studio.shown(name), expected, name);
  assert.equal(await studio.text('csv'), 'a,b,c\n1,0.0000333333333333333,1\n123456789012345,123456789012345,0.333333333333333\n0.00004,0.00004,1000');
  assert.deepEqual(JSON.parse(await studio.text('json'))[1], { a: 123456789012345, b: 123456789012345, c: 0.333333333333333 });
  assert.match(await studio.text('md'), /\| 0\.333333333333333 \|/);
  await page.click('[data-data-tool="pivot"]');
  await page.selectOption('[data-pivot-value]', '2');
  await page.click('[data-pivot]');
  assert.equal(await page.locator('[data-pivot-body]').innerText(), '0.00004\t1000\n1\t1\n123456789012345\t0.333333333333333');
});
const small = 'a,b\n3,=A1/7000000\n-3,=A2/7000000\n2,=A3/7\n9007199254,=A4*A4*A4\n123456789012345,=A5\n1,=A6/30000\n-1234567,=A7/7\n';
check('LK-062 a result that has no room in its cell has fewer digits and still its exponent', small, async (studio, page) => {
  await studio.narrow();
  const values = [3 / 7e6, -3 / 7e6, 2 / 7, 9007199254 ** 3, 123456789012345, 1 / 30000, -1234567 / 7];
  for (const zoom of [100, 80, 160]) {
    await page.locator('[data-grid-zoom]').fill(String(zoom));
    const cells = await page.evaluate(() => [...document.querySelectorAll('[data-cell-c="1"]')].map(input => ({ text: input.value, title: input.title, cut: input.scrollWidth > input.clientWidth })));
    values.forEach((value, i) => {
      const { text, title, cut } = cells[i];
      assert.ok(!cut && Math.abs(Number(text) / value - 1) < 1e-6, `${value} is shown as ${text} at ${zoom}%`);
      // Narrow letters leave room for all digits of some values. Such a cell has no title.
      const whole = String(Number(value.toPrecision(15)));
      assert.equal(title, text === whole ? '' : whole);
    });
    assert.match(cells[0].text, /^4\.28571\d*e-7$/);
  }
  // Going through the cells changes nothing.
  await studio.cell('B1').click();
  for (const key of ['End', 'ArrowDown', 'End', 'Enter', 'ArrowUp']) await page.keyboard.press(key);
  assert.deepEqual([await studio.barText(), await page.locator('[data-undo-btn]').isDisabled()], ['=A2/7000000', true]);
  // A copy has all the digits.
  await studio.cell('A7').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+c');
  await studio.type('A1', '14', 'ArrowRight');
  assert.equal(await studio.cell('B1').inputValue(), '0.000002');
  await studio.cell('A2').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Tab');
  await studio.cell('A3').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+x');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Tab');
  assert.deepEqual((await studio.text('csv')).split('\n').slice(2, 4), ['-176366.714285714,-0.0251952448979591', '0.285714285714286,']);
});
check('LK-062 a stored number with an exponent is shown with it and edited with all its digits', 'a,b\n1,4.285714285714286e-7\n2,123456789012345678901\n3,a long text without room\n', async (studio, page) => {
  await studio.narrow();
  const shown = () => studio.cell('B1').inputValue();
  assert.match(await shown(), /^4\.28571\d*e-7$/);
  assert.equal(await studio.cell('B1').getAttribute('title'), '4.285714285714286e-7');
  await studio.cell('B1').click();
  assert.equal(await shown(), '4.285714285714286e-7');
  await studio.cell('A1').click();
  assert.match(await shown(), /^4\.28571\d*e-7$/);
  assert.equal(await page.locator('[data-undo-btn]').isDisabled(), true);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  await page.keyboard.type('0');
  await page.keyboard.press('Tab');
  assert.equal((await studio.text('csv')).split('\n')[1], '1,4.285714285714286e-70');
  // A long code and text stay as they are. Three dots and the title say that something is missing.
  for (const [name, text] of [['B2', '123456789012345678901'], ['B3', 'a long text without room']]) {
    assert.deepEqual(await studio.cell(name).evaluate(input => [input.value, input.title, getComputedStyle(input).textOverflow]), [text, text, 'ellipsis']);
  }
});
const amounts = 'group,value\nk,5\nk,"1,200"\nk,$50\nm,100\nm,=SUM(B1:B4)\n';
check('LK-063 amounts such as 1,200 and $50 count in formulas, pivot tables, statistics and sorting', amounts, async (studio, page) => {
  assert.equal(await studio.shown('B5'), '1355');
  await studio.cell('B1').click();
  assert.match(await studio.stats(), /Numeric: 5 · text: 0\s+Sum 2710 · avg 542 · median 100\s+Min 5 · max 1355/);
  await page.click('[data-data-tool="pivot"]');
  await page.selectOption('[data-pivot-value]', '1');
  await page.click('[data-pivot]');
  assert.equal(await page.locator('[data-pivot-body]').innerText(), 'k\t1255\nm\t1455');
  await studio.cell('B5').click();
  await studio.menu('del-row');
  await page.click('[data-data-tool="sort"]');
  await page.selectOption('[data-sort-col]', '1');
  await page.click('[data-sort-desc]');
  assert.deepEqual((await studio.grid()).map(row => row[1]), ['1,200', '100', '$50', '5']);
});
check('LK-063 the chart draws calculated amounts', 'n,v\na,"$1,000"\nb,=A3\nc,500\n', async (studio, page) => {
  await studio.bar('B2', '=B1/2');
  await page.click('[data-data-tool="chart"]');
  await page.selectOption('[data-chart-type]', 'bar');
  await page.selectOption('[data-chart-cat]', '0');
  await page.selectOption('[data-chart-val]', '1');
  await page.locator('[data-chart-color]').fill('#ff0000');
  await page.click('[data-chart-draw]');
  // The three bars are 2 : 1 : 1 high.
  const heights = await page.evaluate(() => {
    const canvas = document.querySelector('[data-chart]'), { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), bars = [];
    let inside = false;
    for (let x = 0; x < width; x++) {
      let red = 0;
      for (let y = 0; y < height; y++) if (data[(y * width + x) * 4] > 200 && data[(y * width + x) * 4 + 1] < 60) red++;
      if (red > 5 && !inside) bars.push(0);
      inside = red > 5;
      if (inside) bars[bars.length - 1] = Math.max(bars.at(-1), red);
    }
    return bars;
  });
  assert.equal(heights.length, 3);
  assert.ok(Math.abs(heights[0] / heights[1] - 2) < .05 && Math.abs(heights[1] - heights[2]) <= 1, heights.join());
});
check('LK-064 empty cells and text are not counted as 0', 'a,t,f\n10,x,\n20,y,\n,z,\n,q,\n5,r,\n', async (studio) => {
  for (const [formula, expected] of [['COUNT(A1:A5)', '3'], ['COUNTA(A1:A5)', '3'], ['AVERAGE(A1:A5)', '11.6666666666667'], ['MIN(A1:A5)', '5'], ['MAX(A1:A5)', '20'], ['COUNT(B1:B5)', '0'], ['AVERAGE(A3,A5)', '5']])
    assert.equal(await studio.formula('C1', '=' + formula), expected, formula);
});
check('LK-065 typing into a cell updates the formulas that use it', 'a,b,c\n10,x,=A1*2\n1,y,=C1+1\n', async (studio) => {
  await studio.type('A1', '50');
  assert.deepEqual(await studio.grid(), [['50', 'x', '100'], ['1', 'y', '101']]);
  assert.equal(await studio.text('csv'), 'a,b,c\n50,x,100\n1,y,101');
});
check('LK-066 a click on another cell stores the formula bar and stays in that cell', 'a,b,c\n1,2,3\n4,5,6\n', async (studio, page) => {
  await studio.cell('A1').click();
  await page.locator('[data-formula-bar]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('=B1+C1');
  await studio.cell('B2').click();
  assert.deepEqual([await studio.focused(), await studio.label(), await studio.barText()], ['Cell B2', 'B2', '5']);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('42');
  await page.keyboard.press('Tab');
  assert.deepEqual(await studio.grid(), [['5', '2', '3'], ['4', '42', '6']]);
  await studio.cell('A1').click();
  assert.equal(await studio.barText(), '=B1+C1');
});
const orders = 'item,qty,price,total\npear,3,10,=B1*C1\napple,2,5,=B2*C2\nfig,1,7,=B3*C3\n,,,=SUM(D1:D3)\n';
check('LK-067 totals stay right when rows are sorted or deleted', orders, async (studio, page) => {
  const totals = async () => (await studio.grid()).map(([item, , , total]) => item + ' ' + total);
  await studio.cell('A1').click();
  await studio.menu('sort:asc');
  assert.deepEqual(await totals(), ['apple 10', 'fig 7', 'pear 30', ' 47']);
  await studio.cell('D3').click();
  assert.equal(await studio.barText(), '=B3*C3');
  await studio.cell('A2').click();
  await studio.menu('del-row');
  assert.deepEqual(await totals(), ['apple 10', 'pear 30', ' 40']);
  await studio.cell('D3').click();
  assert.equal(await studio.barText(), '=SUM(D1:D2)');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await totals(), ['pear 30', 'apple 10', 'fig 7', ' 47']);
});
check('LK-067 totals stay right when columns or empty and repeated rows are removed', orders, async (studio, page) => {
  await studio.cell('A1').click();
  await studio.menu('del-col');
  assert.deepEqual(await studio.grid(), [['3', '10', '30'], ['2', '5', '10'], ['1', '7', '7'], ['', '', '47']]);
  await studio.cell('A1').click();
  await studio.menu('del-col');
  assert.deepEqual((await studio.grid()).map(row => row[1]), ['#REF!', '#REF!', '#REF!', '#REF!']);
  await studio.load('e,item,qty,total\n,a,2,=C1*10\n,,,\n,a,2,=C3*10\n,b,3,=C4*10\n');
  await studio.menu('clean');
  assert.deepEqual([await studio.heads(), await studio.grid()], [['item', 'qty', 'total'], [['a', '2', '20'], ['a', '2', '20'], ['b', '3', '30']]]);
  await studio.menu('dedupe');
  assert.deepEqual(await studio.grid(), [['a', '2', '20'], ['b', '3', '30']]);
  await studio.cell('C2').click();
  assert.equal(await studio.barText(), '=B2*10');
});
const notFormulas = 'k,v\na,=== header ===\nb,"=HYPERLINK(""http://x"",""y"")"\nc,=> next\nd,=total\n';
check('LK-360 text that starts with = stays as it is, on screen and in files', notFormulas, async (studio) => {
  assert.deepEqual((await studio.grid()).map(row => row[1]), ['=== header ===', '=HYPERLINK("http://x","y")', '=> next', '=total']);
  assert.equal(await studio.text('csv') + '\n', notFormulas);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await studio.bytes('xlsx'));
  assert.deepEqual(['B2', 'B3', 'B4', 'B5'].map(name => workbook.worksheets[0].getCell(name).value), ['=== header ===', '=HYPERLINK("http://x","y")', '=> next', '=total']);
  await studio.bar('A1', '=PRODUCT(2,3)');
  assert.match(await studio.status(), /^A1 is kept as text, because it is not a formula/);
});
check('LK-361 errors, circles and text are passed on to the formulas that use them', 'a,b,c\n5,x,=A1/0\n6,,=C1+1\n7,,=SUM(C1:C2)\n8,,=C5\n9,,=C4\n1,=B6+1,=B1+1\n', async (studio) => {
  assert.deepEqual((await studio.grid()).map(row => row[2]), ['#DIV/0!', '#DIV/0!', '#DIV/0!', '#CYCLE!', '#CYCLE!', '#VALUE!']);
  assert.equal(await studio.shown('B6'), '#CYCLE!');
  await studio.bar('A2', '=A1/0');
  assert.equal(await studio.status(), 'A2 = #DIV/0!: it divides by zero or by an empty cell.');
  assert.equal(await studio.cell('C6').getAttribute('title'), '#VALUE!: it calculates with a cell that holds text');
  await studio.bar('C5', '3');
  assert.deepEqual([await studio.shown('C4'), await studio.shown('C5')], ['3', '3']);
});
check('LK-362 the arguments of a function can be calculations', 'a,b,c\n10,2,\n20,3,\n', async (studio) => {
  for (const [formula, expected] of [['SUM(A1*2)', '20'], ['SUM(A1+A2)', '30'], ['MAX(A1-A2,3)', '3'], ['SUM(A1*B1,A2*B2)', '80'], ['SUM((A1+A2)/3,A1:A2)', '40']]) assert.equal(await studio.formula('C1', '=' + formula), expected, formula);
});
check('LK-363 a range can reach to the last row of a spreadsheet', 'a,b\n2,\n3,\n4,\n', async (studio) => {
  for (const [formula, expected] of [['SUM(A1:A200000)', '9'], ['SUM(A1:A1048576)', '9'], ['MAX(A1:A1048576)', '4'], ['AVERAGE(A1:A1048576)', '3'], ['COUNT(A1:A1048576)', '3']]) assert.equal(await studio.formula('B1', '=' + formula), expected, formula);
});
check('LK-364 HTML codes are shown and kept as text', 'h&amp;h,&lt;v\n&lt;b&gt; &amp; c,1\n', async (studio, page) => {
  assert.deepEqual([await studio.heads(), await studio.grid()], [['h&amp;h', '&lt;v'], [['&lt;b&gt; &amp; c', '1']]]);
  assert.equal(await page.locator('[data-sort-col] option').first().textContent(), 'A · h&amp;h');
  await studio.cell('A1').click();
  await page.keyboard.press('End');
  await page.keyboard.type('?');
  await page.keyboard.press('Tab');
  assert.equal(await studio.text('csv'), 'h&amp;h,&lt;v\n&lt;b&gt; &amp; c?,1');
});

// ---- The grid
check('LK-365 every row can be reached by scrolling and with the keyboard', lines(1200, i => `r${i},${i},=B${i}*2`, 'n,v,w'), async (studio, page) => {
  await studio.scrollTo(1);
  await studio.cell('A1200').click();
  assert.deepEqual([await studio.shown('C1200'), await studio.label(), await studio.inView('A1200')], ['2400', 'A1200', true]);
  await studio.scrollTo(.5);
  await studio.cell('A600').scrollIntoViewIfNeeded();
  assert.equal(await studio.shown('C600'), '1200');
  await studio.cell('B600').click();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  assert.deepEqual([await studio.focused(), await studio.inView('B640')], ['Cell B640', true]);
  await page.keyboard.press('Control+End');
  assert.deepEqual([await studio.focused(), await studio.inView('C1200')], ['Cell C1200', true]);
  await page.keyboard.press('PageUp');
  assert.match(await studio.focused(), /^Cell C11[89]\d$/);
  await page.keyboard.press('Control+Home');
  assert.deepEqual([await studio.focused(), await studio.inView('A1')], ['Cell A1', true]);
  // What is typed stays when the cell is scrolled out of view.
  await page.keyboard.press('Control+a');
  await page.keyboard.type('typed');
  await studio.scrollTo(1);
  await page.waitForSelector('[data-cell-r="1199"]');
  await studio.cell('B1200').click();
  await page.keyboard.press('Control+Home');
  assert.deepEqual([await studio.shown('A1'), await studio.status()], ['typed', 'Loaded table.csv — 1200 rows × 3 columns.']);
});
check('LK-365 every row of a table with 1,040,000 rows can be reached', null, async (studio, page) => {
  // That is higher than a browser draws a page.
  await page.locator('[data-open]').setInputFiles(file('long.csv', 'n\n' + Array.from({ length: 1040000 }, (_, i) => i + 1).join('\n')));
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded long.csv'), null, { timeout: 60000 });
  await studio.cell('A1').click();
  await page.keyboard.press('Control+End');
  assert.deepEqual([await studio.focused(), await studio.shown('A1040000'), await studio.inView('A1040000')], ['Cell A1040000', '1040000', true]);
  for (const start of [1040000, 600000, 340, 160]) {
    await studio.drawn();
    if (start < 1040000) { await page.evaluate(share => { const box = document.querySelector('[data-grid-scroll]'); box.scrollTop = box.scrollHeight * share; }, start / 1040000); await page.waitForTimeout(100); }
    const box = await page.locator('[data-grid-scroll]').boundingBox();
    const row = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('tr').cells[0].textContent, [box.x + 90, box.y + 300]);
    await studio.cell('A' + row).click();
    // From wherever that is, going up and down keeps the cell in view.
    const at = async () => Number((await studio.focused()).slice(6)), from = await at();
    if (start < 1040000) assert.ok(Math.abs(from - start) < 12000, `${start} led to ${from}`);
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
    assert.deepEqual([await at(), await studio.shown('A' + (from - 40)), await studio.inView('A' + (from - 40))], [from - 40, String(from - 40), true]);
    for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp');
    const up = await at();
    assert.ok(up < from - 60 && await studio.inView('A' + up), `up from ${from} to ${up}`);
    await page.keyboard.press('PageDown');
    const down = await at();
    assert.ok(down > up && await studio.inView('A' + down), `down from ${up} to ${down}, now at ${await at()}`);
  }
  await page.keyboard.press('Control+Home');
  assert.deepEqual([await studio.focused(), await studio.inView('A1')], ['Cell A1', true]);
  await studio.scrollTo(1);
  await studio.cell('A1039999').click();
  assert.equal(await studio.inView('A1040000'), true);
}, { timeout: 180000 });
check('LK-365 Add row shows the new row', lines(450, i => 'r' + i), async (studio, page) => {
  await studio.filter('r44');
  await studio.menu('add-row');
  assert.equal(await studio.status(), 'Row added.');
  assert.deepEqual([await studio.label(), await studio.inView('A451')], ['A451', true]);
  await studio.type('A451', 'new');
  await studio.menu('clear-filter');
  assert.deepEqual([await studio.shown('A451'), await studio.shown('A450'), await studio.inView('A451')], ['new', 'r450', true]);
});
check('LK-366 line breaks stay when a cell is edited', 'a,b\n"12 High St\nLeeds",1\n"x\r\ny",2\n', async (studio, page) => {
  await studio.cell('A1').click();
  await page.keyboard.press('End');
  await page.keyboard.type('.');
  await page.keyboard.press('Tab');
  assert.equal(await studio.text('csv'), 'a,b\n"12 High St\nLeeds.",1\n"x\r\ny",2');
  await studio.cell('A2').click();
  await page.locator('[data-formula-bar]').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('z');
  await page.keyboard.press('Enter');
  assert.equal(await studio.focused(), 'Cell A2');
  assert.equal(await studio.text('csv'), 'a,b\n"12 High St\nLeeds.",1\n"x\ny!\nz",2');
  // Going to such a cell and to the formula bar moves nothing, so that a click still meets what it was aimed at.
  const top = async () => (await studio.cell('B1').boundingBox()).y, before = await top();
  await studio.cell('A2').click();
  await page.locator('[data-formula-bar]').click();
  assert.ok((await page.locator('[data-formula-bar]').boundingBox()).height > 70);
  assert.equal(await top(), before);
  await studio.cell('B2').click();
  assert.deepEqual([await top(), await studio.focused()], [before, 'Cell B2']);
  // A visit to a cell without a change changes nothing.
  await studio.menu('new-book');
  await studio.load('a,"h\r\ni"\n"x\r\ny",2\n', 'again.csv');
  await studio.cell('A1').click();
  await page.locator('[data-formula-bar]').click();
  await page.locator('[data-header="1"]').click();
  await studio.cell('B1').click();
  assert.equal(await studio.text('csv'), 'a,"h\r\ni"\n"x\r\ny",2');
  assert.equal(await page.locator('[data-undo-btn]').isDisabled(), true);
});
check('LK-366 cells with several lines are copied, replaced and emptied like others', 'a,b\n"one\ntwo",1\n"three\nfour",2\nx,3\n', async (studio, page) => {
  await studio.cell('B1').click();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+c');
  await studio.cell('A3').click();
  await page.locator('[data-formula-bar]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.type('new');
  await page.keyboard.press('Enter');
  assert.equal(await studio.text('csv'), 'a,b\n"one\ntwo",1\nnew,2\n"one\ntwo",3');
  await studio.cell('B1').click();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await studio.cell('A2').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await studio.cell('B3').click();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+v');
  assert.deepEqual([await studio.grid(), await studio.barText()], [[['', '1'], ['new', '2'], ['new', '3']], 'new']);
});
const several = 'a,b\n"one\ntwo",x\n"three\r\nfour\nfive",z\nplain,y\n';
check('LK-366 cells with several lines are cut like others, with their line breaks', several, async (studio, page) => {
  const go = async (name, ...keys) => { await studio.cell(name).click(); for (const key of keys) await page.keyboard.press(key); };
  // The clipboard holds something else before.
  await go('B3', 'ArrowLeft', 'Control+c');
  await go('B1', 'ArrowLeft', 'Control+x', 'ArrowRight', 'Control+v', 'Enter');
  assert.equal(await studio.text('csv'), 'a,b\n,"one\ntwo"\n"three\r\nfour\nfive",z\nplain,y');
  await go('A1', 'Control+z', 'Control+z');
  assert.equal(await studio.text('csv') + '\n', several);
  // A part of the text, and the other keys that cut.
  await studio.cell('A2').evaluate(input => { input.focus(); input.setSelectionRange(2, 12); });
  await page.keyboard.press(onMac ? 'Control+x' : 'Shift+Delete'); // Shift+Delete does not cut there.
  assert.deepEqual([await studio.cell('A2').inputValue(), await studio.barText()], ['th ↵ five', 'th\nfive']);
  await go('B3', 'Home', 'Control+v');
  assert.equal(await studio.text('csv'), 'a,b\n"one\ntwo",x\n"th\nfive",z\nplain,"ree\r\nfoury"');
  // The browser's own menu has Cut and Paste only for a field that can be edited while the menu is made.
  const editable = await studio.cell('A2').evaluate(async input => {
    input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    const during = !input.readOnly;
    await new Promise(done => setTimeout(done, 50));
    return [during, !input.readOnly];
  });
  assert.deepEqual(editable, [true, false]);
});
check('LK-368 a row that the filter hides is not deleted', 'n,v\nkeepme,1\ndrop1,2\ndrop2,3\ndrop3,=B2+B3\n', async (studio, page) => {
  await studio.filter('drop');
  assert.equal(await studio.label(), 'A2');
  await studio.menu('del-row');
  assert.equal(await studio.status(), 'Row 2 deleted.');
  assert.deepEqual((await studio.grid()).map(row => row[0]), ['drop2', 'drop3']);
  await studio.filter('nothing');
  assert.deepEqual([await studio.label(), await page.locator('[data-formula-bar]').isDisabled()], ['—', true]);
  await studio.menu('del-row');
  assert.equal(await studio.status(), 'No row is selected, because the filter hides every row. Show all rows first.');
  await studio.menu('clear-filter');
  assert.deepEqual(await studio.grid(), [['keepme', '1'], ['drop2', '3'], ['drop3', '#REF!']]);
});
check('LK-779 cells with only spaces are empty in statistics and when sorting', 'n,x\n5,1\n ,1\n7,1\n-7,1\n\t,1\n', async (studio) => {
  await studio.cell('A1').click();
  assert.match(await studio.stats(), /Values: 5 · empty: 2 · distinct: 3\s+Numeric: 3 · text: 0\s+Sum 5 · avg 1\.66666666666667 · median 5\s+Min -7 · max 7/);
  await studio.menu('sort:asc');
  assert.deepEqual((await studio.grid()).map(row => row[0].trim()), ['-7', '5', '7', '', '']);
  await studio.menu('sort:desc');
  assert.deepEqual((await studio.grid()).map(row => row[0].trim()), ['7', '5', '-7', '', '']);
});
check('LK-781 a table with 50,000 rows is quick to open, click, type and scroll', lines(50000, i => `r${i},${i},${i % 97},"${i % 9},${100 + i % 900}",=B${i}*C${i}`, 'a,b,c,d,e'), async (studio, page) => {
  // How long an action takes with the next frame. The shortest of many counts, because other programs may keep the
  // computer busy.
  const quickest = (count, action) => page.evaluate(`(async () => {
    let least = Infinity;
    for (let i = 0; i < ${count}; i++) {
      const started = performance.now();
      (${action})();
      await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      least = Math.min(least, performance.now() - started);
    }
    return least;
  })()`);
  await studio.cell('B2').click();
  const click = await quickest(15, () => { const cell = document.querySelector(`[data-cell-r="${1 + Math.floor(Math.random() * 9)}"][data-cell-c="1"]`); document.activeElement.blur(); cell.focus(); });
  const type = await quickest(15, () => { const cell = document.querySelector('[data-cell-r="3"][data-cell-c="1"]'); cell.value = String(Math.random()); cell.dispatchEvent(new Event('change', { bubbles: true })); });
  const scroll = await quickest(15, () => { document.querySelector('[data-grid-scroll]').scrollTop += 20000; });
  assert.ok(click < 100 && type < 150 && scroll < 150, `click ${click} ms, type ${type} ms, scroll ${scroll} ms`);
  assert.ok(await page.locator('[data-grid-body] input').count() < 1000);
  await studio.scrollTo(1);
  assert.equal(await studio.shown('E50000'), String(50000 * (50000 % 97)));
}, { timeout: 90000 });
check('LK-790 Enter stores the cell of the last row', 'n\n40\n2\nx\n', async (studio, page) => {
  await studio.type('A3', '=SUM(A1:A2)', 'Enter');
  assert.deepEqual([await studio.shown('A3'), await studio.focused(), await studio.barText()], ['42', 'Cell A3', '=SUM(A1:A2)']);
  await studio.type('A1', '50', 'ArrowUp');
  assert.deepEqual([await studio.shown('A1'), await studio.shown('A3')], ['50', '52']);
  await page.keyboard.press('Control+z');
  assert.deepEqual([await studio.shown('A1'), await studio.shown('A3')], ['40', '42']);
});

// ---- Faults that were found on the way
check('LK-365 the grid zoom changes the size of the cells', lines(400, i => 'r' + i), async (studio, page) => {
  const height = async () => (await studio.cell('A1').boundingBox()).height, before = await height();
  await page.locator('[data-grid-zoom]').fill('150');
  const after = await height();
  assert.ok(after > before * 1.2, `${before} px, then ${after} px`);
  await studio.scrollTo(1);
  await studio.cell('A400').click();
  assert.equal(await studio.inView('A400'), true);
});
check('LK-066 text that is still being typed is not lost when a file opens', 'a\nold\n', async (studio, page) => {
  await holdFiles(page);
  await page.locator('[data-open]').setInputFiles(file('slow.csv', 'a\nnew\n'));
  await page.waitForFunction(() => globalThis.goOn);
  await studio.cell('A1').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('mine');
  await page.evaluate(() => globalThis.goOn());
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded slow.csv'));
  assert.deepEqual(await studio.grid(), [['new']]);
  await page.click('[data-sheet-tab="0"]');
  assert.deepEqual(await studio.grid(), [['mine']]);
  assert.equal(await studio.text('csv'), 'a\nmine');
});
// Makes the page wait before it reads the next file, until goOn() is called.
const holdFiles = page => page.evaluate(() => {
  const own = {};
  let held;
  // In Safari and Firefox the Studios read more than the chosen file, so all that is read waits.
  for (const name of ['arrayBuffer', 'text']) {
    const read = own[name] = Blob.prototype[name];
    Blob.prototype[name] = async function () {
      held ??= new Promise(done => { globalThis.goOn = () => { Object.assign(Blob.prototype, own); done(); }; });
      await held;
      return read.call(this);
    };
  }
});
check('LK-365 a file that is still being read when the page is left does not come back', 'a\nstays\n', async (studio, page) => {
  await holdFiles(page);
  await page.locator('[data-open]').setInputFiles(file('late.csv', 'a\nlate\n'));
  await page.waitForFunction(() => globalThis.goOn);
  const inPage = async hash => { await page.evaluate(hash => { location.hash = hash; }, hash); };
  const own = await page.evaluate(() => location.hash);
  await inPage('#');
  await page.waitForFunction(() => !document.querySelector('[data-grid-body]'));
  await page.evaluate(() => globalThis.goOn());
  await page.waitForTimeout(2500);
  await inPage(own);
  await page.waitForFunction(() => /Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
  assert.deepEqual(await studio.grid(), [['stays']]);
}, { timeout: 60000 });
const stored = { sheets: [
  { name: 't', headers: ['item', '&lt;q', 'total', 'note'], rows: [['pear', '1,200', '=B1*2', '=== x ==='], ['fig', '007', 'a\nb', ''], [' short', '', '', '']] },
  { name: 'Sheet2', headers: ['Name', null], rows: [['Ada', '36'], ['=B1/8', '=SUM(B1:B1)']] },
], activeSheet: 1 };
check('LK-060 a late SQL result does not replace another sheet', 'n\n1\n2\n', async (studio, page) => {
  await page.click('[data-data-tool="sql"]');
  await page.locator('[data-sql]').fill('SELECT count(*) AS amount FROM data');
  await page.locator('[data-sql-replace]').setChecked(true, { force: true });
  await page.click('[data-sql-run]');
  await studio.sheet('contacts');
  const contacts = await studio.grid();
  await page.waitForFunction(() => /^SQL/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 60000 });
  assert.equal(await studio.status(), 'SQL returned 1 row. The grid stays as it is, because you changed the table or the sheet in the meantime.');
  assert.deepEqual(await studio.grid(), contacts);
  await page.click('[data-sheet-tab="0"]');
  await page.click('[data-sql-run]');
  await page.waitForFunction(() => /^SQL/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 60000 });
  assert.deepEqual([await studio.heads(), await studio.grid()], [['amount'], [['2']]]);
  await page.click('[data-undo-btn]');
  assert.deepEqual([await studio.heads(), await studio.grid()], [['n'], [['1'], ['2']]]);
}, { timeout: 120000 });
check('LK-360 a workbook that version 1.1.0 has stored opens unchanged', null, async (studio, page) => {
  await page.waitForFunction(() => /Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
  assert.deepEqual([await studio.heads(), await studio.grid()], [['Name', ''], [['Ada', '36'], ['4.5', '36']]]);
  await page.click('[data-sheet-tab="0"]');
  assert.deepEqual([await studio.heads(), await studio.grid()], [['item', '&lt;q', 'total', 'note'], [['pear', '1,200', '2400', '=== x ==='], ['fig', '007', 'a ↵ b', ''], [' short', '', '', '']]]);
  await studio.cell('C1').click();
  assert.equal(await studio.barText(), '=B1*2');
}, { init: `if (location.protocol.startsWith('http') && !localStorage.getItem('localkit:autosave-data')) localStorage.setItem('localkit:autosave-data', ${JSON.stringify(JSON.stringify(stored))});` });
check('LK-365 the grid works by touch on a phone', lines(500, i => `r${i},${i},=B${i}*2`, 'n,v,w'), async (studio, page) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await studio.scrollTo(1);
  await studio.cell('B500').tap();
  await page.keyboard.type('7');
  await studio.cell('B499').tap();
  assert.equal(await studio.shown('C500'), String((await studio.shown('B500')) * 2));
  await page.locator('[data-formula-bar]').tap();
  await page.locator('[data-formula-bar]').fill('=B498+1');
  await studio.cell('B498').tap();
  assert.deepEqual([await studio.shown('B499'), await studio.shown('C499'), await studio.label()], ['499', '998', 'B498']);
  await page.locator('[data-undo-btn]').evaluate(button => button.click());
  assert.equal(await studio.label(), 'B499');
}, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
check('LK-062 LK-064 formulas in an .xlsx file give in Excel what the grid shows', 'a,b\n10,=A1/3\n,=AVERAGE(A1:A4)\n007,"=SUM(A1:A4)"\n"1,200",=A4*2\n,=B1/0\n', async (studio) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await studio.bytes('xlsx'));
  const values = [2, 3, 4, 5, 6].map(r => workbook.worksheets[0].getCell('B' + r).value);
  // 007 is text in the file, and a function would leave it out there. So those two cells hold the result.
  assert.deepEqual(values, [{ formula: 'A2/3', result: 10 / 3 }, 1217 / 3, 1217, { formula: 'A5*2', result: 2400 }, { formula: 'B2/0', result: { error: '#DIV/0!' } }]);
});
