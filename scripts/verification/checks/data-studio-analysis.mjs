// Checks of SQL, pivot tables, sorting, filters and charts in Data Studio, done with the mouse and the keyboard.
import assert from 'node:assert/strict';
import { driver } from './data-studio-grid.mjs';

export const checks = [];
const check = (name, csv, test, { timeout, ...options } = {}) => checks.push({ tool: 'data-suite', name, timeout, run: async ({ open }) => {
  const page = await (await open({ plainHttp: true, ...options })).openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  const studio = driver(page), status = '#tool-widget [role=status]';
  if (csv !== null) await studio.load(csv);
  await test(Object.assign(studio, {
    // Builds a pivot and returns its lines.
    async pivot(group, value, aggregate) {
      await page.click('[data-data-tool="pivot"]');
      await page.selectOption('[data-pivot-group]', String(group));
      await page.selectOption('[data-pivot-value]', String(value));
      await page.selectOption('[data-pivot-agg]', aggregate);
      await page.click('[data-pivot]');
      return page.evaluate(() => [...document.querySelectorAll('[data-pivot-body] tr')].map(line => [...line.cells].map(cell => cell.textContent)));
    },
    // Runs a query and returns the status.
    async sql(query) {
      await page.click('[data-data-tool="sql"]');
      if (query) await page.fill('[data-sql]', query);
      await page.click('[data-sql-run]');
      await page.waitForFunction(status => /^(?:SQL |The query )/.test(document.querySelector(status).textContent), status, { timeout: 60000 });
      return studio.status();
    },
    async chart(type, category, value, title = '') {
      await page.click('[data-data-tool="chart"]');
      await page.selectOption('[data-chart-type]', type);
      await page.selectOption('[data-chart-cat]', String(category));
      await page.selectOption('[data-chart-val]', String(value));
      await page.fill('[data-chart-title]', title);
      await page.locator('[data-chart-color]').fill('#ff0000');
      // Notes what is written on the canvas.
      await page.evaluate(() => { window.written = []; const own = CanvasRenderingContext2D.prototype, { fillText } = own; if (!own.noted) { own.noted = true; own.fillText = function (text, ...rest) { window.written.push(text); return fillText.call(this, text, ...rest); }; } });
      await page.click('[data-chart-draw]');
      return studio.status();
    },
    written: () => page.evaluate(() => window.written),
    // The number of pixels of every colour on the canvas, and the rows in which red ones are.
    pixels: () => page.evaluate(() => {
      const canvas = document.querySelector('[data-chart]'), { data, width } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), counts = {};
      let top = Infinity, bottom = -1;
      for (let i = 0; i < data.length; i += 4) {
        const color = [data[i], data[i + 1], data[i + 2], data[i + 3]].join(), y = Math.floor(i / 4 / width);
        counts[color] = (counts[color] || 0) + 1;
        if (data[i] > 200 && data[i + 1] < 40) { top = Math.min(top, y); bottom = y; }
      }
      return { counts, height: bottom - top + 1 };
    }),
  }), page);
} });
const run = (page, action) => page.evaluate(action => document.querySelector(`[data-menu-action="${action}"]`).click(), action);
const tab = (page, i) => page.click(`[data-sheet-tab="${i}"]`);

const scores = 'team,score\nred,10\nred,\nred,20\nblue,5\nblue,-3\ngrey,\n10,1\n9,2\n';
check('LK-068 blank cells are left out of averages, minimums and maximums', scores, async studio => {
  // The results of SELECT team, avg(score) ... GROUP BY team in SQLite.
  for (const [aggregate, expected] of [['avg', ['2', '1', '1', '', '15']], ['min', ['2', '1', '-3', '', '10']], ['max', ['2', '1', '5', '', '20']], ['count', ['1', '1', '2', '0', '2']], ['sum', ['2', '1', '2', '', '30']]]) {
    assert.deepEqual(await studio.pivot(0, 1, aggregate), ['9', '10', 'blue', 'grey', 'red'].map((team, i) => [team, expected[i]]), aggregate);
  }
});
check('LK-068 a pivot finds the first date, adds up times and says what it leaves out', 'who,day,hours,mixed\na,2024-03-05,08:30,1\na,1999-12-31,20:15,n/a\nb,2024-01-01,01:00,2\n', async studio => {
  assert.deepEqual([await studio.pivot(0, 1, 'min'), await studio.pivot(0, 2, 'sum')], [[['a', '1999-12-31'], ['b', '2024-01-01']], [['a', '28:45'], ['b', '01:00']]]);
  assert.deepEqual([await studio.pivot(0, 1, 'sum'), (await studio.status()).endsWith('Dates cannot be added up. Choose count, avg, min or max.')], [[['a', ''], ['b', '']], true]);
  assert.deepEqual([await studio.pivot(0, 3, 'sum'), (await studio.status()).endsWith('1 cell without a number is left out.')], [[['a', '1'], ['b', '2']], true]);
});

const totals = 'item,qty,price,total\nx,3,10,=B1*C1\ny,1,5,=B2*C2\nz,2,4,=B3*C3\nx,3,10,=B4*C4\nx,6,5,=B5*C5\n';
check('LK-069 pivot, filter, sort, duplicates and chart labels use the results of formulas', totals, async (studio, page) => {
  assert.deepEqual(await studio.pivot(0, 3, 'sum'), [['x', '90'], ['y', '5'], ['z', '8']]);
  assert.deepEqual(await studio.pivot(3, 0, 'count'), [['5', '1'], ['8', '1'], ['30', '3']]);
  await studio.filter('30');
  assert.match(await studio.status(), /^3 rows match/);
  await page.click('[data-clear-filter]');
  await page.click('[data-sort-head="3"]');
  assert.deepEqual((await studio.grid()).map(row => row[0] + row[3]), ['y5', 'z8', 'x30', 'x30', 'x30']);
  await page.click('[data-dedupe]');
  assert.match(await studio.status(), /^Removed 1 duplicate/);
  await studio.chart('bar', 3, 1);
  const written = await studio.written();
  assert.ok(written.includes('30') && !written.some(text => text.startsWith('=')), written.join());
  // Sorting by another column takes the results along.
  await page.click('[data-sort-head="1"]');
  assert.equal(await studio.text('csv'), 'item,qty,price,total\ny,1,5,5\nz,2,4,8\nx,3,10,30\nx,6,5,30');
});

check('LK-070 SQL on the sample sales finds the largest and smallest numbers', null, async (studio, page) => {
  await studio.sheet('sales');
  assert.match(await studio.sql('SELECT MIN(Units) AS low, MAX(Units) AS high, SUM(Revenue) AS total FROM data WHERE Units > 90'), /^SQL returned 1 rows/);
  assert.deepEqual([await studio.heads(), await studio.grid()], [['low', 'high', 'total'], [['98', '158', '24090']]]);
  await page.click('[data-undo-btn]');
  assert.match(await page.locator('[data-sql-columns]').textContent(), /^Columns: Month \(text\), Product \(text\), Units \(whole numbers\), Revenue \(whole numbers\)\.$/);
  await page.selectOption('[data-sql-example]', 'sum');
  await studio.sql();
  assert.deepEqual(await studio.grid(), [['988']]);
});
check('LK-071 decimals, dates and formulas come back as they are, and what is only passed on keeps its form', 'item,price,day,part,ok\npen,19.90,2024-03-15,=B1/3,TRUE\nink,$5.25,1999-01-02,=B2*2,false\nnib,,,,\n', async (studio, page) => {
  await studio.sql('SELECT * FROM data ORDER BY price');
  assert.equal(await studio.text('csv'), 'item,price,day,part,ok\nink,$5.25,1999-01-02,10.5,false\npen,19.90,2024-03-15,6.63333333333333,TRUE\nnib,,,,');
  await page.click('[data-undo-btn]');
  await page.locator('[data-sql-replace]').evaluate(box => { box.checked = false; });
  assert.match(await studio.sql("SELECT CAST(price AS DECIMAL(10,2)) AS p, 0.1 + 0.2 AS s, day, NULL AS n, DATE '2022-02-03' AS d, TIME '10:00:00' AS t FROM data ORDER BY day LIMIT 1"), /Grid unchanged/);
  assert.equal(await page.locator('[data-sql-out]').textContent(), '1 rows × 6 columns\np | s | day | n | d | t\n5.25 | 0.3 | 1999-01-02 | NULL | 2022-02-03 | 10:00:00');
});
check('LK-071 a query can be stopped, ends with the tool and explains its errors', 'a\n1\n2\n', async (studio, page) => {
  await page.click('[data-data-tool="sql"]');
  const endless = async () => {
    await page.fill('[data-sql]', 'SELECT count(*) FROM range(100000000000000)');
    await page.click('[data-sql-run]');
    await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent === 'Running the query…', null, { timeout: 60000 });
  };
  const running = () => page.workers().filter(worker => worker.url().startsWith('blob:') || /duckdb/.test(worker.url())).length;
  await endless();
  assert.deepEqual([running(), await page.locator('[data-sql-run]').textContent()], [1, 'Stop']);
  await page.click('[data-sql-run]');
  await page.waitForFunction(() => document.querySelector('[data-sql-run]').textContent === 'Run SQL');
  assert.deepEqual([await studio.status(), await studio.grid()], ['The query was stopped.', [['1'], ['2']]]);
  assert.match(await studio.sql("SELECT json_extract('{}', '$')"), /^SQL failed: json_extract needs the DuckDB extension "json"/);
  await endless();
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => !document.querySelector('[data-sql-run]'));
  for (let i = 0; i < 600 && running(); i++) await page.waitForTimeout(100);
  assert.equal(running(), 0);
}, { timeout: 90000 });
check('SQL starts its engine once, and every query sees the sheet as it is', 'a\n1\n2\n', async (studio, page) => {
  const running = () => page.workers().filter(worker => /blob:|duckdb/.test(worker.url())).length, count = () => page.locator('[data-sql-out]').textContent();
  let started = 0;
  page.on('worker', () => { started++; });
  await page.click('[data-data-tool="sql"]');
  await page.locator('[data-sql-replace]').evaluate(box => { box.checked = false; });
  const steps = [['SELECT sum(a) AS s FROM data', 's\n3'], ['CREATE TABLE mine AS SELECT a * 10 AS b FROM data', ''], ['DELETE FROM data', ''], ['SELECT a FROM nothing', ''], ['SELECT count(*) AS n, (SELECT sum(b) FROM mine) AS b FROM data', 'n | b\n2 | 30']];
  for (const [query, expected] of steps) { await studio.sql(query); assert.ok((await count()).endsWith(expected), query + ': ' + await count()); }
  await studio.type('A1', '40');
  await studio.sql('SELECT sum(a) AS s FROM data');
  assert.ok((await count()).endsWith('s\n42'), await count());
  await studio.sql('DROP TABLE data; CREATE VIEW data AS SELECT 1 AS x');
  // The sheet cannot take the place of a view. After that the engine starts again.
  await studio.sql('SELECT sum(a) AS s FROM data');
  await studio.sql('SELECT i FROM range(1200000) t(i)');
  assert.match(await studio.status(), /^SQL returned 1000000 rows\..* Only the first 1,000,000 rows were read/);
  await studio.sql('SELECT sum(a) AS s FROM data');
  assert.ok((await count()).endsWith('s\n42'), await count());
  assert.deepEqual([running(), started], [1, 2]);
}, { timeout: 120000 });
check('LK-370 the default query returns every row and column as it is', 'ticket,owner\n#101,Ann\n#102,Bob\n103,Cy\n', async (studio, page) => {
  await studio.sql();
  assert.deepEqual(await studio.grid(), [['#101', 'Ann'], ['#102', 'Bob'], ['103', 'Cy']]);
  await studio.load('skills\nhtml;css\njs;ts\nsql;python\n', 'skills.csv');
  await studio.sql();
  assert.deepEqual([await studio.heads(), await studio.grid()], [['skills'], [['html;css'], ['js;ts'], ['sql;python']]]);
});

check('LK-367 the same values are sorted the same way from every order', 'house,no\n9,1\n10B,2\n,3\n10,4\n2,5\n100,6\n', async (studio, page) => {
  const column = async () => (await studio.grid()).map(row => row[0]);
  await run(page, 'sort:asc');
  assert.deepEqual(await column(), ['2', '9', '10', '100', '10B', '']);
  await run(page, 'sort:desc');
  assert.deepEqual(await column(), ['100', '10', '9', '2', '10B', '']);
});

const slices = 'who,value,small,zero\nA,50,0.02,0\nB,-30,0.08,0\nC,30,0.05,\n';
check('LK-369 a pie says which slice is which and refuses values below zero', slices, async (studio, page) => {
  assert.match(await studio.chart('pie', 0, 1), /^No pie chart was drawn, because "value" has values below zero, such as -30 in row 2/);
  assert.match(await studio.chart('pie', 0, 3), /every value in "zero" is zero/);
  await studio.sheet('sales');
  assert.equal(await studio.chart('pie', 0, 2, 'Units'), 'Chart drawn: pie of Units by Month.');
  const written = await studio.written();
  for (const text of ['Units', 'Jan', 'Aug', '120', '12.1%', '158', '16.0%']) assert.ok(written.includes(text), text + ' in ' + written.join());
  // Eight colours, each with an area in proportion to its value.
  const { counts } = await studio.pixels(), areas = Object.entries(counts).filter(([color]) => !/^(16,19,15|207,214,200),/.test(color)).map(([, count]) => count).sort((a, b) => b - a).slice(0, 8);
  const units = [158, 142, 135, 121, 120, 110, 104, 98], total = areas.reduce((sum, area) => sum + area, 0);
  areas.forEach((area, i) => assert.ok(Math.abs(area / total - units[i] / 988) < .015, `${area} of ${total} for ${units[i]}`));
  assert.match(await page.locator('[data-chart]').getAttribute('aria-label'), /^Chart: Units, pie of Units by Month\. Jan 120, Feb 135,/);
});
check('LK-784 small and negative values fill the chart, and the axis has numbers', slices, async studio => {
  for (const type of ['bar', 'line']) {
    await studio.chart(type, 0, 2);
    assert.ok((await studio.pixels()).height > (type === 'bar' ? 240 : 180), type);
    assert.deepEqual((await studio.written()).slice(0, 5), ['0.00', '0.02', '0.04', '0.06', '0.08']);
  }
  await studio.chart('bar', 0, 1);
  assert.deepEqual((await studio.written()).slice(0, 6), ['-40', '-20', '0', '20', '40', '60']);
});
check('LK-784 a chart leaves out blank cells and says so', 'n,v\na,1\nb,\nc,text\nd,4\n', async studio => {
  assert.equal(await studio.chart('line', 0, 1), 'Chart drawn: line of v by n. 2 rows have no number there and are left out.');
  assert.match(await studio.chart('bar', 1, 0), /^No chart was drawn, because "n" has no numbers/);
});
check('LK-785 a chart cannot be downloaded before it is drawn', 'n,v\na,1\n', async (studio, page) => {
  await run(page, 'chart-png');
  assert.deepEqual([await studio.status(), await page.locator('[data-export-links] a').count()], ['Draw a chart first.', 0]);
  await studio.chart('bar', 0, 1);
  await run(page, 'chart-png');
  await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent === 'Chart PNG ready.');
});

check('LK-782 the sort arrow stays with its column and its sheet', 'a,b,c,empty\n1,2,3,\n4,1,6,\n', async (studio, page) => {
  const arrows = () => page.evaluate(() => [...document.querySelectorAll('[data-sort-head]')].map(button => button.textContent.replace('⇅', '').trim()).join('|'));
  await page.click('[data-sort-head="1"]');
  await studio.cell('A1').click();
  await run(page, 'del-col');
  assert.deepEqual([await arrows(), /sorted by A ascending/.test(await page.locator('[data-stats]').textContent())], ['↑||', true]);
  await page.click('[data-sort-head="1"]');
  assert.deepEqual((await studio.grid()).map(row => row[1]), ['3', '6']);
  await studio.cell('C1').click();
  await studio.type('A1', ' ');
  await studio.type('A2', ' ');
  await run(page, 'clean');
  assert.deepEqual([await studio.heads(), await arrows()], [['c'], '↑']);
  await studio.sheet('contacts');
  await page.click('[data-sort-head="0"]');
  await page.click('[data-sheet-close="1"]');
  assert.deepEqual([await studio.heads(), await arrows(), /sorted/.test(await page.locator('[data-stats]').textContent())], [['c'], '', false]);
});
check('LK-783 a pivot goes away with its sheet', 'team,pts\nred,1\nblue,2\n', async (studio, page) => {
  const shown = () => page.locator('[data-pivot-result]').isVisible();
  await studio.pivot(0, 1, 'sum');
  assert.equal(await shown(), true);
  await studio.sheet('contacts');
  assert.equal(await shown(), false);
  await studio.pivot(0, 3, 'max');
  await tab(page, 0);
  assert.equal(await shown(), false);
  await studio.pivot(0, 1, 'sum');
  await page.click('[data-sheet-close="0"]');
  assert.equal(await shown(), false);
  // Undo brings the closed sheet back in front of this one, at the same place.
  await studio.pivot(0, 3, 'max');
  await page.click('[data-undo-btn]');
  assert.deepEqual([await studio.heads(), await shown()], [['team', 'pts'], false]);
  await studio.pivot(0, 1, 'sum');
  await page.click('[data-pivot-load]');
  assert.deepEqual([await studio.heads(), await studio.grid(), await shown()], [['team', 'sum(pts)'], [['blue', '2'], ['red', '1']], false]);
});

check('A cell is as wide as its column and shows as much as fits', 'a,b\n1,a long text that would not fit into a narrow cell\n2,=1/3\n', async (studio, page) => {
  const widths = () => page.evaluate(() => { const cell = document.querySelector('[data-cell-r="0"][data-cell-c="1"]'); return [cell.offsetWidth, cell.parentElement.clientWidth, cell.scrollWidth <= cell.clientWidth]; });
  const [field, column, whole] = await widths();
  assert.ok(whole && column - field < 8 && column > 200, [field, column].join());
  assert.equal(await studio.cell('B2').inputValue(), '0.333333333333333');
  await studio.narrow();
  // How many digits fit depends on the font. Two more would be cut off.
  const cut = (text) => studio.cell('B2').evaluate((cell, more) => { const shown = cell.value; cell.value = more ?? shown; const over = cell.scrollWidth > cell.clientWidth; cell.value = shown; return over; }, text);
  const shown = await studio.cell('B2').inputValue();
  assert.match(shown, /^0\.3{8,14}$/);
  assert.deepEqual([(await widths())[0], await studio.cell('B2').getAttribute('title'), await cut(), await cut(shown + '33')], [118, '0.333333333333333', false, true]);
}, { viewport: { width: 1280, height: 800 } });
