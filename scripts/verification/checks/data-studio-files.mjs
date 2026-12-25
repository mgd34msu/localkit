// Checks of the files that Data Studio opens and exports, and of cells pasted from other programs.
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

export const checks = [];
const check = (name, test, { timeout, ...options } = {}) => checks.push({ tool: 'data-suite', name, timeout, run: async ({ open }) => {
  const session = await open({ plainHttp: true, ...options }), page = await session.openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  await test(driver(page), page, session);
} });

function driver(page) {
  const cell = name => page.locator(`[data-cell-r="${name.slice(1) - 1}"][data-cell-c="${name.charCodeAt(0) - 65}"]`);
  const status = () => page.locator('#tool-widget [role=status]:not(.dialog-status)').textContent();
  const self = {
    cell, status,
    async open(name, contents) {
      await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
      await page.locator('[data-open]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents) });
      await page.waitForFunction(() => /^(?:Loaded|Could not)/.test(document.querySelector('#tool-widget [role=status]').textContent));
      return status();
    },
    // The headers and the rows on the page
    grid: () => page.evaluate(() => [[...document.querySelectorAll('[data-header]')], ...[...document.querySelectorAll('[data-grid-body] tr:not(.grid-gap)')].map(line => [...line.querySelectorAll('input')])].map(line => line.map(field => field.value))),
    tabs: () => page.evaluate(() => [...document.querySelectorAll('[data-sheet-tab]')].map(tab => tab.firstChild.data)),
    menu: action => page.evaluate(action => document.querySelector(`[data-menu-action="${action}"]`).click(), action),
    // Works with the fields of "Open & export".
    async panel(run) { await self.menu('doc-panel'); await run(); await page.click('[data-dock-close]'); },
    separator: value => self.panel(() => page.selectOption('[data-separator]', value)),
    async download(kind) {
      await page.evaluate(kind => { document.querySelector('[data-export-links]').textContent = ''; document.querySelector(`[data-export="${kind}"]`).click(); }, kind);
      await page.waitForFunction(() => /^Export (?:ready|failed)/.test(document.querySelector('#tool-widget [role=status]').textContent));
      assert.match(await status(), /^Export ready/);
      return page.evaluate(async () => { const link = document.querySelector('[data-export-links] a'); const blob = await (await fetch(link.href)).blob(); return { name: link.download, text: await blob.text(), bytes: /xlsx$/.test(link.download) ? [...new Uint8Array(await blob.arrayBuffer())] : null }; });
    },
    text: async kind => (await self.download(kind)).text,
    async type(name, text) { await cell(name).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(text); await page.keyboard.press('Tab'); },
    // Puts a text on the clipboard like another program does.
    async copy(text) {
      await page.evaluate(text => {
        const area = document.createElement('textarea');
        area.id = 'other-program';
        document.body.append(area);
        area.value = text;
        area.focus();
        area.select();
      }, text);
      await page.keyboard.press('Control+c');
      await page.evaluate(() => document.querySelector('#other-program').remove());
    },
    async paste(name, text) { await self.copy(text); await cell(name).click(); await page.keyboard.press('Control+v'); },
    // Waits until everything is stored, and opens the page again.
    async reload() {
      await page.waitForTimeout(2500);
      await page.reload();
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
    },
  };
  return self;
}

// ---- Opening
check('LK-009 opening a file adds a sheet to the workbook, and Undo takes it away', async (studio, page) => {
  await studio.type('A1', 'HANDTYPED');
  assert.equal(await studio.open('Data.csv', 'a,b\n1,2\n'), 'Loaded Data.csv — 1 rows × 2 columns. Added as a new sheet.');
  assert.deepEqual([await studio.tabs(), await studio.grid()], [['Sheet1', 'Data'], [['a', 'b'], ['1', '2']]]);
  await studio.open('Data.csv', 'c\n3\n');
  assert.deepEqual(await studio.tabs(), ['Sheet1', 'Data', 'Data 2']);
  await page.click('[data-undo-btn]');
  await page.click('[data-undo-btn]');
  assert.deepEqual([await studio.tabs(), await studio.grid()], [['Sheet1'], [['Column A'], ['HANDTYPED']]]);
  await page.click('[data-redo-btn]');
  await studio.reload();
  assert.deepEqual(await studio.tabs(), ['Sheet1', 'Data']);
  await page.click('[data-sheet-tab="0"]');
  assert.equal(await studio.cell('A1').inputValue(), 'HANDTYPED');
});
check('LK-009 every sheet of an Excel file is added with a name of its own, and an empty workbook is replaced', async (studio, page) => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Plan').addRows([['a'], [1]]);
  book.addWorksheet('People').addRows([['n'], [], ['Ada']]);
  const bytes = await book.xlsx.writeBuffer();
  assert.equal(await studio.open('book.xlsx', bytes), 'Loaded book.xlsx — 2 sheets.');
  assert.equal(await page.locator('[data-undo-btn]').isDisabled(), true);
  assert.equal(await studio.open('book.xlsx', bytes), 'Loaded book.xlsx — 2 sheets. Added as new sheets.');
  assert.deepEqual(await studio.tabs(), ['Plan', 'People', 'Plan 2', 'People 2']);
  await page.click('[data-sheet-tab="3"]');
  assert.deepEqual(await studio.grid(), [['n'], [''], ['Ada']]);
});
check('LK-009 a file from Your Files is added to the stored workbook', async (studio, page, session) => {
  await studio.type('A1', 'My own entry');
  await studio.menu('exp:csv');
  await page.waitForFunction(() => /^Export ready/.test(document.querySelector('#tool-widget [role=status]').textContent));
  await page.waitForTimeout(2500);
  await page.goto('about:blank');
  await page.goto(session.origin + '/#/gallery');
  await page.locator('[data-action="lib-open"]').first().click();
  await page.waitForFunction(() => /^Loaded/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
  assert.deepEqual(await studio.tabs(), ['Sheet1', 'data-studio']);
  await studio.reload();
  await page.click('[data-sheet-tab="0"]');
  assert.equal(await studio.cell('A1').inputValue(), 'My own entry');
});
check('LK-009 New workbook starts again, and the one before can be opened', async (studio, page) => {
  await studio.open('first.csv', 'a\n1\n');
  await studio.menu('new-book');
  assert.deepEqual([await studio.tabs(), await studio.grid()], [['Sheet1'], [['Column A'], ['']]]);
  await studio.open('second.csv', 'b\n2\n');
  assert.deepEqual(await studio.tabs(), ['second']);
  await page.getByRole('button', { name: 'Open first', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-header]').value === 'a');
  assert.deepEqual(await studio.tabs(), ['first']);
});
check('LK-074 LK-788 JSON files open with nested values, lists of values and blank lines', async (studio) => {
  const opens = async (name, text, expected) => { assert.match(await studio.open(name, text), /^Loaded/); assert.deepEqual(await studio.grid(), expected); };
  await opens('people.json', '[{"id":1,"tags":["a","b"],"addr":{"city":"London"}}]', [['id', 'tags', 'addr'], ['1', '["a","b"]', '{"city":"London"}']]);
  assert.equal(JSON.parse(JSON.parse(await studio.text('json'))[0].addr).city, 'London');
  await opens('numbers.json', '[1,2,3]', [['value'], ['1'], ['2'], ['3']]);
  await opens('lines.ndjson', '{"a":1}\r\n{"a":{"q":5}}\r\n\r\n', [['a'], ['1'], ['{"q":5}']]);
  await opens('values.jsonl', '5\n6\n', [['value'], ['5'], ['6']]);
  assert.equal(await studio.open('broken.json', '[{'), 'Could not open that file as table data. It is not valid JSON.');
});
check('LK-373 a CSV file with 200,000 rows opens and is exported again', async (studio, page) => {
  page.setDefaultTimeout(100000);
  const text = 'id;amount;city\n' + Array.from({ length: 200000 }, (_, i) => `${i};${i / 4};Köln ${i % 7}`).join('\n');
  assert.equal(await studio.open('long.csv', text), 'Loaded long.csv — 200000 rows × 3 columns. Its columns are separated by semicolons.');
  assert.match(await page.locator('[data-stats-panel]').textContent(), /Min 0 · max 199999/);
  assert.equal(await studio.text('csv'), text.replaceAll(';', ','));
}, { timeout: 120000 });
check('LK-376 a CSV file in Windows-1252 keeps its letters, and the message names the encoding', async (studio) => {
  assert.match(await studio.open('win.csv', Buffer.from('Name;Ort\r\nZoë;Köln\r\nJosé;Málaga\r\n', 'latin1')), /^Loaded win\.csv — 2 rows × 2 columns\. The text .* read as Windows-1252\. Its columns are separated by semicolons\.$/);
  assert.equal(await studio.text('csv'), 'Name,Ort\nZoë,Köln\nJosé,Málaga');
});
check('LK-378 files separated by semicolons open in the right columns, and the separator can be chosen', async (studio, page) => {
  assert.equal(await studio.open('semi.csv', 'Name;Preis;Ort\r\nBrot;1,50;Köln\r\nMilch;0,99;Ulm\r\n'), 'Loaded semi.csv — 2 rows × 3 columns. Its columns are separated by semicolons.');
  assert.deepEqual(await studio.grid(), [['Name', 'Preis', 'Ort'], ['Brot', '1,50', 'Köln'], ['Milch', '0,99', 'Ulm']]);
  await studio.menu('new-book');
  await studio.open('list.csv', 'title\na;b\nc;d\n');
  assert.deepEqual(await studio.grid(), [['title'], ['a;b'], ['c;d']]);
  await studio.separator(';');
  assert.deepEqual([await studio.tabs(), await studio.grid()], [['list'], [['title', ''], ['a', 'b'], ['c', 'd']]]);
  await studio.separator('');
  assert.deepEqual((await studio.grid())[1], ['a;b']);
  // After an edit the sheet stays as it is.
  await studio.type('A1', 'mine');
  await studio.separator('|');
  assert.deepEqual([await studio.status(), (await studio.grid())[1]], ['The next CSV or TSV file is read with this separator.', ['mine']]);
  await studio.open('bars.tsv', 'x|y,z\n1|2\n');
  assert.deepEqual(await studio.grid(), [['x', 'y,z'], ['1', '2']]);
});
check('LK-376 blank rows of CSV and Excel files stay, so that row numbers match', async (studio) => {
  assert.equal(await studio.open('gaps.csv', 'n,m\n1,2\n\n3,4\n\n'), 'Loaded gaps.csv — 3 rows × 2 columns. 1 row is blank.');
  assert.deepEqual(await studio.grid(), [['n', 'm'], ['1', '2'], ['', ''], ['3', '4']]);
});

// ---- Pasting
check('LK-379 a block of cells is pasted into the cells from the selected one on', async (studio, page) => {
  await studio.paste('A1', '1\t2\r\n3\t4\r\n');
  assert.deepEqual(await studio.grid(), [['Column A', 'Column B'], ['1', '2'], ['3', '4']]);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Cell A1');
  await studio.paste('B2', '=A1*10\t"one\ntwo"\tx\n\t"five" stars');
  assert.equal(await studio.text('csv'), 'Column A,Column B,Column C,Column D\n1,2,,\n3,10,"one\ntwo",x\n,,"""five"" stars",');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await studio.grid(), [['Column A', 'Column B'], ['1', '2'], ['3', '4']]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await studio.grid(), [['Column A'], ['']]);
});
check('LK-379 text with one line, and the text of one cell, still go into one cell', async (studio, page) => {
  await studio.open('t.csv', 'a,b\n"one\ntwo",x\ny,z\n');
  await studio.copy('"quoted" text');
  await studio.cell('A2').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Tab');
  await studio.cell('B1').click();
  for (const key of ['ArrowLeft', 'Control+c', 'ArrowDown', 'ArrowRight', 'Control+v', 'Tab']) await page.keyboard.press(key);
  assert.equal((await studio.text('csv')).split('\n').slice(3).join('\n'), '"""quoted"" texty","one\ntwo"');
  // The other program had one cell with two lines.
  await studio.cell('B1').click();
  await studio.copy('"p\nq"\r\n');
  await studio.cell('B1').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+v');
  assert.match(await studio.text('csv'), /^a,b\n"one\ntwo","p\nq"\n/);
});
check('LK-379 Ctrl+Z takes back what was pasted over text that was just typed, and then that text', async (studio, page) => {
  const steps = async (field, typed, clip, expected) => {
    await studio.copy(clip);
    await field.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(typed);
    await page.keyboard.press('Control+v');
    assert.deepEqual(await studio.grid(), expected[0], `${typed}: pasted`);
    for (const [i, key] of ['Control+z', 'Control+z', 'Control+y', 'Control+y', 'Control+z', 'Control+z'].entries()) {
      await page.keyboard.press(key);
      assert.deepEqual(await studio.grid(), expected[[1, 2, 1, 0, 1, 2][i]], `${typed}: ${key}, step ${i + 1}`);
    }
  };
  const grid = (a1, b1 = '2', head = ['a', 'b']) => [head, [a1, b1], ['3', '4']];
  await studio.open('t.csv', 'a,b\n1,2\n3,4\n');
  await steps(studio.cell('A1'), 'half', 'p\tq\n', [grid('p', 'q'), grid('half'), grid('1')]);
  await steps(studio.cell('A1'), 'p', 'p\tq\n', [grid('p', 'q'), grid('p'), grid('1')]);
  await steps(studio.cell('A1'), 'half', '"l1\nl2"\n', [grid('halfl1 ↵ l2'), grid('half'), grid('1')]);
  await steps(page.locator('[data-header="0"]'), 'half', 'K\tV\nx\ty\n', [grid('x', 'y', ['K', 'V']), grid('1', '2', ['half', 'b']), grid('1')]);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+y');
  assert.equal(await studio.text('csv'), 'K,V\nx,y\n3,4');
  await page.click('[data-undo-btn]');
  await page.click('[data-undo-btn]');
  // What is typed after that belongs to the browser until it is taken back.
  await studio.paste('A1', 'p\tq\n');
  await page.keyboard.type('later');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await studio.grid(), grid('p', 'q'));
  await page.keyboard.press('Control+z');
  assert.deepEqual(await studio.grid(), grid('1'));
});
check('LK-379 pasted cells leave out rows that the filter hides, and go into headers as well', async (studio, page) => {
  await studio.open('f.csv', 'k,v\nyes,1\nno,2\nyes,3\n');
  await page.click('[data-data-tool="filter"]');
  await page.fill('[data-filter-text]', 'yes');
  await page.click('[data-filter]');
  await studio.paste('B1', '10\n30\n50\n');
  assert.equal(await studio.text('csv'), 'k,v\nyes,10\nno,2\nyes,30\n,50');
  await studio.copy('Key\tValue\tNote\nyes\t7\tn\n');
  await page.locator('[data-header="0"]').click();
  await page.keyboard.press('Control+v');
  assert.match(await studio.text('csv'), /^Key,Value,Note\nyes,7,n\nno,2,\n/);
});

// ---- Exporting
const odd = 'na|me,Score,Score\n"x\ty",7,8\n"p\rq",1,2\n"l1\nl2","a|b","a\\|b"\n';
check('LK-780 cells with tabs and carriage returns are quoted in TSV and CSV files', async (studio) => {
  await studio.open('odd.csv', odd);
  assert.equal(await studio.text('tsv'), 'na|me\tScore\tScore\n"x\ty"\t7\t8\n"p\rq"\t1\t2\n"l1\nl2"\ta|b\ta\\|b');
  assert.equal(await studio.text('csv'), 'na|me,Score,Score\nx\ty,7,8\n"p\rq",1,2\n"l1\nl2",a|b,a\\|b');
});
check('LK-371 the JSON export keeps two columns with the same name', async (studio) => {
  await studio.open('odd.csv', odd);
  assert.deepEqual(JSON.parse(await studio.text('json'))[0], { 'na|me': 'x\ty', Score: 7, Score_2: 8 });
});
check('LK-787 Markdown and HTML exports keep bars, line breaks and letters', async (studio, page) => {
  await studio.open('odd.csv', odd + 'Köln,1,2\n');
  assert.equal(await studio.text('md'), '| na\\|me | Score | Score |\n| --- | --- | --- |\n| x\ty | 7 | 8 |\n| p<br>q | 1 | 2 |\n| l1<br>l2 | a\\|b | a\\\\\\|b |\n| Köln | 1 | 2 |');
  const { text } = await studio.download('html');
  assert.match(text, /<meta charset="utf-8">/);
  assert.match(text, /<td>l1<br>l2<\/td>/);
});
check('LK-786 export names keep letters of every script and dots', async (studio, page) => {
  await studio.open('t.csv', 'a\n1\n');
  for (const [typed, expected] of [['résumé', 'résumé.csv'], ['Отчёт', 'Отчёт.csv'], ['売上', '売上.csv'], ['Q1.2026', 'Q1.2026.csv'], ['a/b: c?', 'a-b-c.csv'], ['report.CSV', 'report.csv'], ['???', 'data-studio.csv'], ['', 'data-studio.csv']]) {
    await studio.panel(() => page.fill('[data-export-name]', typed));
    assert.equal((await studio.download('csv')).name, expected);
  }
});
check('LK-062 text exports have 15 digits, and the Excel file has all', async (studio, page) => {
  await studio.open('d.csv', 'a,b\n19.9,=A1*3\n0.30000000000000004,=0.1+0.2\n');
  assert.equal(await studio.text('csv'), 'a,b\n19.9,59.7\n0.30000000000000004,0.3');
  assert.deepEqual(JSON.parse(await studio.text('json')).map(row => row.b), [59.7, 0.3]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from((await studio.download('xlsx')).bytes));
  assert.deepEqual([book.worksheets[0].getCell('B2').result, book.worksheets[0].getCell('B3').result], [19.9 * 3, 0.1 + 0.2]);
});
check('LK-789 a renamed sheet keeps its name after a reload', async (studio, page) => {
  await studio.open('abc.csv', 'a\n1\n');
  await page.waitForTimeout(2500);
  await page.fill('[data-sheet-name]', 'Budget');
  await page.click('[data-sheet-rename]');
  await studio.reload();
  assert.deepEqual(await studio.tabs(), ['Budget']);
});
