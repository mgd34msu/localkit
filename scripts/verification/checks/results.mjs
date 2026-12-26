// What a page offers after a tool has run: tables, the editable text, the JSON tree, charts, pinned results and samples.
import assert from 'node:assert/strict';
import { fillText, processorTime } from '../browser.mjs';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import initSqlJs from 'sql.js';
import Papa from 'papaparse';

const clipboard = { context: { permissions: ['clipboard-read', 'clipboard-write'] } };
const csv = (text, name = 'data.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const press = (page, action) => page.locator(`.result-tools [data-action="${action}"]`).first().click();
// Reads the clipboard after an action that copies. The marker shows that something new arrived.
async function copied(page, action) {
  await page.evaluate(() => navigator.clipboard.writeText('(nothing copied)'));
  await action();
  await page.waitForFunction(async () => await navigator.clipboard.readText() !== '(nothing copied)', null, { timeout: 30000 }).catch(() => {});
  return page.evaluate(() => navigator.clipboard.readText());
}
const fromSpreadsheet = (text) => Papa.parse(text, { delimiter: '\t' }).data;
const cells = (page, column = 1) => page.locator(`#result tbody tr:visible td:nth-child(${column})`).allInnerTexts();
const count = (page) => page.locator('[data-table-count]').innerText();
const sortBy = (page, name) => page.locator('#result').getByRole('columnheader', { name, exact: true }).click();
async function appendLines(page, ...lines) {
  await page.locator('#result .text-output').first().click();
  await page.keyboard.press('Control+End');
  for (const line of lines) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
}
async function sqliteFile(statements) {
  const folder = dirname(createRequire(import.meta.url).resolve('sql.js'));
  const SQL = await initSqlJs({ wasmBinary: await readFile(join(folder, 'sql-wasm.wasm')) });
  const db = new SQL.Database();
  db.run(statements);
  return { name: 'shop.sqlite', mimeType: 'application/octet-stream', buffer: Buffer.from(db.export()) };
}

export const checks = [
  {
    tool: 'sqlite-viewer',
    name: 'LK-046 LK-462 tools that only show a table copy that table, not the word undefined',
    async run({ open }) {
      const session = await open(clipboard), { page } = session;
      const runs = [
        ['sqlite-viewer', { files: await sqliteFile("CREATE TABLE items(name, qty); INSERT INTO items VALUES ('Bolt', 5), ('Nut\nM4', 7)"), query: 'SELECT * FROM items' }, [['name', 'qty'], ['Bolt', '5'], ['Nut\nM4', '7']]],
        ['common-ports-reference', { query: 'ssh' }, null],
        ['cidr-overlap-analyzer', { input: '10.0.0.0/8\n10.1.0.0/16' }, null],
        ['jwks-viewer', {}, null],
      ];
      for (const [id, values, expected] of runs) {
        const shown = await session.runTool(id, values);
        assert.doesNotMatch(shown.content, /undefined/, id);
        assert.ok(shown.table.length > 0, id);
        const text = await copied(page, () => press(page, 'copy'));
        assert.equal(fromSpreadsheet(text).length, shown.table.length + 1, id + ': ' + text);
        if (expected) assert.deepEqual(fromSpreadsheet(text), expected);
      }
    },
  },
  {
    tool: 'ndjson-filter',
    name: 'LK-462 no empty Root line under several records',
    async run({ open }) {
      const session = await open();
      await session.runTool('ndjson-filter');
      assert.equal(await session.page.locator('#result .tree').count(), 0);
    },
  },
  {
    tool: 'sql-playground',
    name: 'LK-312 cells with line breaks and tabs stay in their row and column when pasted',
    async run({ open }) {
      const session = await open(clipboard), { page } = session;
      const rows = [['id', 'note', 'qty'], ['1', 'line A\nline B', '5'], ['2', 'has\ttab', '6'], ['3', '"quoted" 5" pipe', '7']];
      await session.runTool('sql-playground', { files: csv(Papa.unparse(rows)), query: 'SELECT * FROM data' });
      assert.deepEqual(fromSpreadsheet(await copied(page, () => press(page, 'copy'))), rows);
      // A tool that returns only a table.
      await session.runTool('csv-analyzer', { input: '"two\nlines",b\n1,2' });
      assert.equal(fromSpreadsheet(await copied(page, () => press(page, 'copy')))[1][0], 'two\nlines');
      await copied(page, () => press(page, 'copy-rich'));
      const html = await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text());
      assert.match(html, /<td[^>]*>two<br[^>]*>lines<\/td>/);
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-316 filter, sorting and count cover all rows, not only the first 500',
    async run({ open }) {
      const session = await open(), { page } = session;
      const table = (length) => 'n,name\n' + Array.from({ length }, (_, i) => `${length - i},row${length - i}`).join('\n');
      await session.runTool('csv-studio', { input: table(800) });
      assert.equal(await count(page), '800 of 800 rows');
      const filter = page.getByLabel('Filter table rows');
      await filter.fill('ROW42');
      assert.equal(await count(page), '11 of 800 rows');
      await filter.fill('row7');
      assert.equal(await count(page), '111 of 800 rows');
      await sortBy(page, 'n');
      assert.deepEqual((await cells(page)).slice(0, 4), ['7', '70', '71', '72']);
      await filter.fill('');
      assert.deepEqual((await cells(page)).slice(0, 3), ['1', '2', '3']);
      assert.equal((await cells(page)).length, 500);
      assert.match(await page.locator('#result').innerText(), /first 500 rows/);
      await sortBy(page, 'n');
      assert.deepEqual((await cells(page)).slice(0, 3), ['800', '799', '798']);
      await filter.fill('nothing like this');
      assert.equal(await count(page), '0 of 800 rows');
      for (const [length, note] of [[1, false], [500, false], [501, true]]) {
        await session.runTool('csv-studio', { input: table(length) });
        assert.equal(await count(page), `${length} of ${length} rows`);
        assert.equal(await page.getByText('Preview shows the first 500 rows.').isVisible(), note);
      }
      await session.runTool('csv-studio', { input: 'n,name' });
      assert.equal(await count(page), '0 of 0 rows');
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-316 typing in the filter of 100,000 rows stays quick',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('csv-formatter', { files: csv('n,name,city\n' + Array.from({ length: 100000 }, (_, i) => `${i},person ${i},Oslo`).join('\n')) });
      assert.equal(await count(page), '100000 of 100000 rows');
      for (const text of ['p', 'pe', 'person 9', 'person 99', 'person 9999', '']) {
        const time = await processorTime(page, () => page.evaluate((text) => {
          const filter = document.querySelector('[data-table-filter]');
          filter.value = text;
          filter.dispatchEvent(new Event('input', { bubbles: true }));
          void document.body.offsetHeight;
        }, text));
        assert.ok(time < 3000, `${Math.round(time)} ms for "${text}"`);
      }
      await page.getByLabel('Filter table rows').fill('person 99999');
      assert.equal(await count(page), '1 of 100000 rows');
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-317 columns sort by value: thousands, money, percentages, sizes and dates',
    async run({ open }) {
      const session = await open(), { page } = session;
      const columns = {
        count: ['850', '999', '1,250', '10,000'], price: ['$1.25', '$1.5', '$9', '$10'], change: ['-10%', '-5%', '3%', '12%'],
        size: ['20 B', '900 KB', '1.5 MB', '2 MB'], day: ['03/02/2024', '12/01/2025', '01/15/2026', '02/01/2026'], plain: ['-10', '-1', '2.5', '9'],
      };
      const names = Object.keys(columns), order = [2, 0, 3, 1];
      await session.runTool('csv-studio', { input: Papa.unparse([names, ...order.map((i) => names.map((name) => columns[name][i]))]) });
      for (const [index, name] of names.entries()) {
        await sortBy(page, name);
        assert.deepEqual(await cells(page, index + 1), columns[name], name);
        await sortBy(page, name);
        assert.deepEqual(await cells(page, index + 1), [...columns[name]].reverse(), name + ' descending');
      }
      const exported = await session.runTool('csv-studio', { input: 'v\n2 MB\n500 B\n30 KB', sort: 'v' });
      assert.equal(exported.files[0].bytes.toString(), 'v\n500 B\n30 KB\n2 MB');
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-317 sizes with a bare 0 and times with AM and PM sort by value',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('csv-studio', { input: 'size,du,t\n1.5 GB,1.5G,1:00 PM\n0,0,9:30 AM\n20 MB,20M,12:15 AM\n900 KB,900K,11:00 PM' });
      for (const [index, [name, expected]] of [['size', ['0', '900 KB', '20 MB', '1.5 GB']], ['du', ['0', '900K', '20M', '1.5G']], ['t', ['12:15 AM', '9:30 AM', '1:00 PM', '11:00 PM']]].entries()) {
        await sortBy(page, name);
        assert.deepEqual(await cells(page, index + 1), expected);
      }
      const exported = await session.runTool('csv-studio', { input: 'size\n1.5 GB\n0\n20 MB\n900 KB', sort: 'size' });
      assert.equal(exported.files[0].bytes.toString(), 'size\n0\n900 KB\n20 MB\n1.5 GB');
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-317 durations with s, m, h and d sort by length',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('csv-studio', { input: 'age,uptime\n30m,2h\n2h,1h30m\n45s,5d12h\n1h,50m 10s' });
      await sortBy(page, 'age');
      assert.deepEqual(await cells(page, 1), ['45s', '30m', '1h', '2h']);
      await sortBy(page, 'uptime');
      assert.deepEqual(await cells(page, 2), ['50m 10s', '1h30m', '2h', '5d12h']);
      const exported = await session.runTool('csv-studio', { input: 'age\n30m\n2h\n45s\n1h', sort: 'age' });
      assert.equal(exported.files[0].bytes.toString(), 'age\n45s\n30m\n1h\n2h');
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-744 dates and numbers stay on one line, long words do not make the table endlessly wide, and it is printed completely',
    async run({ open }) {
      for (const width of [1280, 390]) {
        const session = await open({ context: { viewport: { width, height: 900 } } }), { page } = session;
        const measure = async (input) => {
          await session.runTool('csv-studio', { input });
          return page.evaluate(() => {
            const lines = (cell) => { const range = document.createRange(); range.selectNodeContents(cell); return new Set([...range.getClientRects()].map((part) => Math.round(part.top))).size; };
            return { lines: [...document.querySelectorAll('#result tbody tr:first-child td')].map(lines), heading: document.querySelector('#result thead tr').offsetHeight, table: document.querySelector('#result table').offsetWidth, page: document.documentElement.scrollWidth };
          });
        };
        const orders = await measure('transaction_id,customer_name,registration_date,date,amount,note\n1001,Ada Lovelace,2024-01-05,2024-02-05,"1,250.00",Paid in full');
        assert.deepEqual(orders.lines.slice(0, 5), [1, 1, 1, 1, 1], `${width}: ${orders.lines}`);
        assert.deepEqual((await measure('customer_identification_number,date,amount\n1,2024-01-05,"1,250.00"')).lines, [1, 1, 1]);
        const long = await measure(`${'h'.repeat(300)},link,when,n\n1,https://example.test/${'path'.repeat(80)},2024-01-05T10:00:00Z,-5`);
        assert.deepEqual([long.lines[2], long.lines[3]], [1, 1]);
        assert.ok(long.table < 900, `${width}: ${long.table} px`);
        assert.ok(long.page <= width, `${width}: the page is ${long.page} px wide`);
      }
      // On paper as well, where nothing can be scrolled.
      const session = await open(), { page } = session, { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      for (const [count, last] of [[8, 'last'], [20, 'last'], [4, 'https://example.test/' + 'abcdefghi/'.repeat(24) + 'last']]) {
        await session.runTool('csv-studio', { input: Array.from({ length: count }, (_, i) => 'column' + i).join() + '\n' + [...Array(count - 1).fill('2024-01-05'), last].join() });
        await page.locator('#result .text-output').evaluate((node) => node.remove());
        const sheet = await (await getDocument({ data: new Uint8Array(await page.pdf({ format: 'A4' })), verbosity: 0 }).promise).getPage(1);
        const items = (await sheet.getTextContent()).items.filter((item) => item.str.trim());
        assert.ok(items.every((item) => item.transform[4] + item.width <= sheet.view[2]), `${count} columns: text beyond the edge of the paper`);
        const text = items.map((item) => item.str).join('');
        assert.ok(text.includes('last'), text);
        if (count < 20) assert.equal(text.split('2024-01-05').length, count, text);
        assert.equal(await page.locator('.breaks-words, .is-measured').count(), 0);
      }
    },
  },
  {
    tool: 'markdown-preview',
    name: 'LK-744 a table without rows in a shown document has nothing to sort',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('markdown-preview', { input: '| a | b |\n|---|---|' });
      await page.locator('#result th').first().click();
      assert.equal(await page.locator('#result th button, #result [data-table-filter]').count(), 0);
      await session.runTool('markdown-preview', { input: '| a |\n|---|\n| 10 |\n| 9 |' });
      await sortBy(page, 'a');
      assert.deepEqual(await cells(page), ['9', '10']);
      assert.equal(session.log.filter((line) => line.startsWith('pageerror')).join(), '');
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-328 copying, passing on, pinning and downloading use the edited result',
    async run({ open }) {
      const session = await open({ ...clipboard, init: () => { Object.getPrototypeOf(speechSynthesis).speak = (speech) => { window.spokenText = speech.text; }; } }), { page } = session;
      await session.runTool('json-formatter', { input: '{"z":9}' });
      const edited = '{\n  "z": 9\n}\nalpha\nbeta';
      await appendLines(page, 'alpha', 'beta');
      assert.equal(await copied(page, () => press(page, 'copy')), edited);
      assert.equal(await copied(page, () => press(page, 'copy-rich')), edited);
      await press(page, 'speak-result');
      assert.equal(await page.evaluate(() => window.spokenText), edited);
      const file = await page.locator('a.download-link').evaluate(async (link) => (await fetch(link.href)).text());
      assert.equal(file, edited);
      await press(page, 'pin-result');
      await page.locator('#run').click();
      await page.getByText('Changes since pinned').click();
      assert.match(await page.locator('#pinned-diff .removed').innerText(), /alpha\nbeta$/);
      await appendLines(page, 'alpha', 'beta');
      await press(page, 'send-to');
      await page.locator('[data-send-to][data-kind="text"]').first().click();
      await page.waitForFunction((text) => !location.hash.endsWith('json-formatter') && document.querySelector('#tool-form textarea')?.value === text, edited);
      // An emptied box is empty, and a line break at the end is one line break.
      await session.runTool('uppercase', { input: 'abc' });
      await appendLines(page, '');
      assert.equal(await copied(page, () => press(page, 'copy')), 'ABC\n');
      await page.locator('#result .text-output').press('Control+A');
      await page.keyboard.press('Delete');
      await page.keyboard.type('x');
      assert.equal(await copied(page, () => press(page, 'copy')), 'x');
    },
  },
  {
    tool: 'uppercase',
    name: 'an edited result has the line breaks that are seen, and its last one stays',
    async run({ open }) {
      const session = await open(clipboard), { page } = session, box = page.locator('#result .text-output');
      const paste = async () => {
        await page.locator('#tool-form textarea').first().click();
        for (const key of ['Control+a', 'Control+c']) await page.keyboard.press(key);
        await box.click();
        for (const key of ['Control+End', 'Control+v']) await page.keyboard.press(key);
      };
      for (const [input, steps, wanted] of [
        ['abc', ['Enter'], 'ABC\n'],
        ['abc', ['Enter', 'Enter', 'Backspace'], 'ABC\n'],
        ['abc', ['Enter', paste], 'ABC\nabc'],
        ['abc\ndef', ['Backspace', 'Backspace', 'Backspace'], 'ABC\n'],
        // Chromium and Safari take the last line break away as soon as something stands behind it.
        ['abc\n', ['Enter', 'x'], 'ABC\nx\n'],
        ['abc\n', ['Enter'], 'ABC\n\n'],
        ['abc\n', ['Control+a', 'x'], 'x\n'],
        ['abc\n', ['Control+a', 'Delete', 'x'], 'x'],
      ]) {
        await session.runTool('uppercase', { input });
        await box.click();
        await page.keyboard.press('Control+End');
        for (const step of steps) await (typeof step === 'string' ? page.keyboard.press(step) : step());
        assert.equal(await copied(page, () => press(page, 'copy')), wanted, JSON.stringify([input, ...steps]));
      }
    },
  },
  {
    tool: 'uppercase',
    name: 'LK-328 the next tool in a chain follows the edits, and a restored run shows the original',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('uppercase', { input: 'one' });
      await page.locator('[data-send-output]').first().selectOption('lowercase');
      const next = page.locator('.second-tool .text-output');
      await page.waitForFunction(() => document.querySelector('.second-tool .text-output')?.textContent === 'one');
      await appendLines(page, 'TWO');
      await page.waitForFunction(() => document.querySelector('.second-tool .text-output')?.textContent === 'one\ntwo');
      assert.equal(await next.innerText(), 'one\ntwo');
      await page.locator('#tool-form textarea').first().fill('three');
      await page.waitForFunction(() => document.querySelector('.second-tool .text-output')?.textContent === 'three');
      await page.locator('[data-run-history]').nth(1).click();
      assert.equal(await page.locator('#result .text-output').first().innerText(), 'ONE');
      await page.waitForFunction(() => document.querySelector('.second-tool .text-output')?.textContent === 'one');
    },
  },
  {
    tool: 'csv-chart',
    name: 'LK-494 a column of small fractions fills the height of the chart',
    async run({ open }) {
      const session = await open(), { page } = session;
      const heights = async (values, mode = 'Bar') => {
        await session.runTool('csv-chart', { input: 'day,rate\n' + values.map((value, i) => `${i},${value}`).join('\n'), column: 'rate', mode });
        return page.locator('canvas.chart').evaluate((canvas, bars) => {
          const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
          const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
          const probe = document.createElement('canvas').getContext('2d');
          probe.fillStyle = accent; probe.fillRect(0, 0, 1, 1);
          const colour = probe.getImageData(0, 0, 1, 1).data, step = (width - 95) / bars;
          return Array.from({ length: bars }, (_, i) => {
            const x = Math.round(60 + (i + 0.5) * step);
            let sum = 0;
            for (let y = 0; y < height; y++) if ([0, 1, 2].every((c) => Math.abs(data[(y * width + x) * 4 + c] - colour[c]) < 6)) sum++;
            return sum;
          });
        }, values.length);
      };
      const usual = await heights([1, 2, 3, 4, 5]);
      const small = await heights([0.001, 0.002, 0.003, 0.004, 0.005]);
      assert.ok(usual[4] > 200, usual.join());
      small.forEach((height, i) => assert.ok(Math.abs(height - usual[i]) <= 2, small.join() + ' instead of ' + usual.join()));
      const below = await heights([-0.5, -0.25]);
      assert.ok(below[0] > 200 && Math.abs(below[0] - 2 * below[1]) <= 3, below.join());
      assert.deepEqual(await heights([0, 0]), [0, 0]);
    },
  },
  {
    tool: 'csv-chart',
    name: 'LK-494 the value labels of a chart fit beside it, with their minus sign',
    async run({ open }) {
      const session = await open({ init: () => {
        const draw = CanvasRenderingContext2D.prototype.fillText;
        window.labels = [];
        CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
          if (this.textAlign === 'right' && this.canvas.isConnected) window.labels.push({ text, start: x - this.measureText(text).width });
          draw.call(this, text, x, y);
        };
      } }), { page } = session;
      for (const [values, expected] of [
        [[-0.000456, -0.000123, 0.00011], ['0.00011', '0', '-0.000456']], [[1e20, 5e19], ['1E20', '0']], [[2.5e17, 1e17], ['2.5E17', '0']], [[-1.23e-5, 2e-5], ['2E-5', '0', '-1.23E-5']],
        [[-123e-120, 5e-119], ['5E-119', '0', '-1.23E-118']], [[-123456, 250000], ['250K', '0', '-123K']], [[1, 2, 3], ['3', '0']], [[0, 0], ['1', '0']],
      ]) for (const mode of ['Bar', 'Line']) {
        await page.evaluate(() => { window.labels = []; });
        await session.runTool('csv-chart', { input: 'day,rate\n' + values.map((value, i) => `d${i},${value}`).join('\n'), column: 'rate', mode });
        const labels = await page.evaluate(() => window.labels);
        assert.deepEqual(labels.map(({ text }) => text), expected);
        assert.ok(labels.every(({ start }) => start >= 2), JSON.stringify(labels));
      }
    },
  },
  {
    tool: 'jwt-inspect',
    name: 'LK-727 Try sample loads input that the tool accepts and finds something in',
    async run({ open }) {
      const session = await open(), { page } = session;
      const expected = {
        'jwt-inspect': /"name": "Ada"/, 'json-unescape': /^He said "hello"/, 'github-url-parser': /nodejs/, 'markdown-toc': /\[Install\]\(#install\)/,
        'markdown-link-extractor': /https:\/\/example\.test\/manual/, 'jwt-decoder': /"name": "Ada"/, 'git-commands': /git switch/, 'http-headers-reference': /Cache-Control/,
        'duplicate-word-finder': /blue/, 'repeated-phrase-finder': /the blue sky/, 'query-string-builder': /^q=hello\+world&lang=en/, 'utm-cleaner': /^https:\/\/example\.test\/article\?id=7$/,
        'invisible-char-inspector': /U\+200B/, 'user-agent': /Chrome/,
      };
      for (const [id, pattern] of Object.entries(expected)) {
        await session.openTool(id);
        await page.locator('[data-action="sample-tool"]').click();
        await page.locator('#run').click();
        await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result').firstElementChild && !document.querySelector('#result .result-empty'));
        const text = await page.locator('#result').innerText();
        assert.equal(await page.locator('#result .error').count(), 0, `${id}: ${text}`);
        assert.match(text, pattern, id);
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'LK-728 Copy link says that very long input is too large for a link',
    async run({ open }) {
      const session = await open(clipboard), { page } = session;
      await session.openTool('word-counter');
      const link = async (text) => {
        await page.locator('#tool-form textarea').fill(text);
        return copied(page, async () => { await page.locator('[data-action="copy-link"]').click(); await page.waitForTimeout(200); });
      };
      assert.match(await link('Grüße 😀 & more'), /#\/tool\/word-counter\?d=[\w-]+$/);
      const short = await page.evaluate(() => navigator.clipboard.readText());
      for (const length of [20000, 200000]) {
        await page.evaluate(() => document.querySelectorAll('.toast').forEach((node) => { node.textContent = ''; }));
        await fillText(page.locator('#tool-form textarea'), 'a'.repeat(length));
        await page.locator('[data-action="copy-link"]').click();
        await page.getByText('These inputs are too large for a link.').waitFor();
      }
      assert.equal(session.log.filter((line) => line.startsWith('pageerror')).join(), '');
      await page.goto('about:blank');
      await page.goto(short);
      assert.equal(await page.locator('#tool-form textarea').inputValue(), 'Grüße 😀 & more');
    },
  },
  {
    tool: 'csv-duplicates',
    name: 'LK-744 result tables can be sorted with the keyboard',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('csv-duplicates', { input: 'name,n\nBo,2\nAda,1\nBo,2\nAda,1' });
      await page.getByLabel('Filter table rows').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.closest('th')?.textContent), 'name');
      await page.keyboard.press('Enter');
      const heading = page.getByRole('columnheader', { name: 'name' });
      assert.equal(await heading.getAttribute('aria-sort'), 'ascending');
      assert.deepEqual([...new Set(await cells(page))], ['Ada', 'Bo']);
      await page.keyboard.press('Space');
      assert.equal(await heading.getAttribute('aria-sort'), 'descending');
      assert.deepEqual([...new Set(await cells(page))], ['Bo', 'Ada']);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      assert.equal(await heading.getAttribute('aria-sort'), null);
      assert.equal(await page.getByRole('columnheader', { name: 'n', exact: true }).getAttribute('aria-sort'), 'ascending');
    },
  },
  {
    tool: 'json-viewer',
    name: 'LK-744 JSON paths can be copied with the keyboard',
    async run({ open }) {
      const session = await open(clipboard), { page } = session;
      await session.runTool('json-viewer', { input: '{"a b":[{"id":7}]}' });
      for (const path of ['$', '$["a b"]', '$["a b"][0].id']) {
        const button = page.getByRole('button', { name: 'Copy the path ' + path, exact: true });
        if (!await button.isVisible()) await page.locator('.tree summary').last().click();
        await button.focus();
        const openBefore = await page.locator('.tree details[open]').count();
        assert.equal(await copied(page, () => page.keyboard.press('Enter')), path);
        assert.equal(await page.locator('.tree details[open]').count(), openBefore);
      }
    },
  },
  {
    tool: 'json-minifier',
    name: 'LK-745 a pinned result is compared only with the same tool and can be unpinned',
    async run({ open }) {
      const session = await open(), { page } = session;
      const pin = page.locator('[data-action="pin-result"]').first(), changes = page.getByText('Changes since pinned');
      const inApp = async (id, input) => {
        await page.evaluate((next) => { location.hash = '#/tool/' + next; }, id);
        await page.waitForFunction((next) => location.hash.endsWith(next) && document.querySelector('h1')?.textContent.toLowerCase().includes(next.split('-').at(-1)), id);
        await page.locator('#tool-form textarea').first().fill(input);
        await page.locator('#run').click();
        await page.locator('#result .text-output').waitFor();
        await page.waitForTimeout(400);
      };
      await session.runTool('json-minifier', { input: '{"b": 2}' });
      await pin.click();
      assert.equal(await pin.getAttribute('aria-pressed'), 'true');
      await inApp('uppercase', 'kitten');
      assert.equal(await changes.count(), 0);
      assert.equal(await pin.getAttribute('aria-pressed'), 'false');
      await inApp('json-minifier', '{"b": 3}');
      await changes.waitFor();
      assert.equal(await pin.getAttribute('aria-pressed'), 'true');
      await pin.click();
      assert.equal(await pin.getAttribute('aria-pressed'), 'false');
      assert.equal(await changes.count(), 0);
      await inApp('json-minifier', '{"b": 4}');
      assert.equal(await changes.count(), 0);
    },
  },
  {
    tool: 'unicode-inspector',
    name: 'LK-745 a long result that has little in common with the pinned one does not block the page',
    async run({ open }) {
      const session = await open(), { page } = session;
      const text = (change) => Array.from({ length: 12000 }, (_, i) => String.fromCharCode(40 + change(i) % 80)).join('');
      await session.runTool('unicode-inspector', { input: text((i) => i * 31) });
      await page.locator('[data-action="pin-result"]').click();
      await page.locator('#tool-form textarea').fill(text((i) => i * i * 17));
      await page.locator('#run').click();
      await page.getByText('This result differs too much from the pinned one').waitFor();
    },
  },
  {
    tool: 'json-viewer',
    name: 'LK-746 a long list says how many items are not shown and shows them on request',
    async run({ open }) {
      const session = await open(clipboard), { page } = session, tree = page.locator('#result .tree');
      await session.runTool('json-viewer', { input: JSON.stringify(Array.from({ length: 620 }, (_, i) => 'val' + i)) });
      assert.match(await tree.innerText(), /370 more items not shown/);
      await page.getByRole('button', { name: 'Show the next 250 items' }).focus();
      await page.keyboard.press('Enter');
      assert.match(await tree.innerText(), /"val499"[^]*120 more items not shown/);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.path), '$[250]');
      await page.getByRole('button', { name: 'Show 120 items' }).click();
      assert.match(await tree.innerText(), /"val619"\s*$/);
      assert.equal(await copied(page, () => page.getByRole('button', { name: 'Copy the path $[619]', exact: true }).click()), '$[619]');
      await session.runTool('json-viewer', { input: JSON.stringify(Object.fromEntries(Array.from({ length: 251 }, (_, i) => ['k' + i, i]))) });
      assert.match(await tree.innerText(), /1 more key not shown/);
      await session.runTool('json-viewer', { input: JSON.stringify(Array.from({ length: 250 }, (_, i) => i)) });
      assert.doesNotMatch(await tree.innerText(), /not shown/);
      // Fourteen levels: the deepest ones open with a button.
      await session.runTool('json-viewer', { input: '{"a":'.repeat(14) + '1' + '}'.repeat(14) });
      await tree.evaluate((node) => { for (const box of node.querySelectorAll('details')) box.open = true; });
      await page.locator('[data-tree-more]').click();
      await tree.evaluate((node) => { for (const box of node.querySelectorAll('details')) box.open = true; });
      assert.equal(await tree.locator('[data-path]').last().getAttribute('data-path'), '$' + '.a'.repeat(14));
    },
  },
  {
    tool: 'exif-viewer',
    name: 'the date of a photo is shown and copied as the photo states it, whatever the zone of this computer is',
    async run({ open }) {
      // A JPEG of one pixel gets an EXIF block with Make and DateTime.
      const session = await open({ context: { ...clipboard.context, timezoneId: 'America/Chicago' } }), { page } = session;
      await session.openTool('exif-viewer');
      const picture = Buffer.from(await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
        canvas.getContext('2d').fillRect(0, 0, 8, 8);
        return [...new Uint8Array(await (await new Promise((done) => canvas.toBlob(done, 'image/jpeg'))).arrayBuffer())];
      }));
      const tiff = Buffer.alloc(38 + 6 + 20);
      tiff.write('MM\0*', 0, 'latin1');
      tiff.writeUInt32BE(8, 4);
      tiff.writeUInt16BE(2, 8);
      [[0x010f, 6, 38, 'Canon\0'], [0x0132, 20, 44, '2024:07:14 18:22:05\0']].forEach(([tag, length, at, text], i) => {
        tiff.writeUInt16BE(tag, 10 + i * 12); tiff.writeUInt16BE(2, 12 + i * 12); tiff.writeUInt32BE(length, 14 + i * 12); tiff.writeUInt32BE(at, 18 + i * 12);
        tiff.write(text, at, 'latin1');
      });
      const head = Buffer.from([0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0]);
      const photo = { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([picture.subarray(0, 2), head, tiff, picture.subarray(2)]) };
      for (const id of ['exif-viewer', 'image-metadata']) {
        assert.match((await session.runTool(id, { files: photo })).tree, /Make "Canon"ModifyDate "2024-07-14 18:22:05"/);
        assert.equal(JSON.parse(await copied(page, () => press(page, 'copy'))).ModifyDate, '2024-07-14 18:22:05');
      }
    },
  },
  {
    tool: 'glassmorphism-generator',
    name: 'no word of a tool name is broken in the heading of its page',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.openTool('glassmorphism-generator');
      const lists = await Promise.all(['reference-catalog', 'catalog-additions'].map((name) => readFile(new URL(`../../../src/${name}.json`, import.meta.url), 'utf8')));
      const texts = lists.flatMap((list) => JSON.parse(list).map((entry) => entry[1]));
      assert.ok(texts.includes('Glassmorphism Generator'));
      for (const width of [1440, 1280, 1100, 900, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const broken = await page.evaluate((texts) => {
          const heading = document.querySelector('.tool-heading h1'), range = document.createRange(), own = heading.textContent;
          const found = texts.filter((text) => {
            heading.textContent = text;
            return [...text.matchAll(/[^\s/-]+/g)].some(({ index, 0: word }) => {
              range.setStart(heading.firstChild, index);
              range.setEnd(heading.firstChild, index + word.length);
              return new Set([...range.getClientRects()].map((part) => Math.round(part.top))).size > 1;
            });
          });
          heading.textContent = own;
          return found;
        }, texts);
        assert.deepEqual(broken, [], `${width} pixels`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} pixels: the page is too wide`);
      }
      // An endless word breaks instead of leaving the page, and a short name stays beside the buttons.
      const rename = (text) => page.evaluate((text) => { document.querySelector('.tool-heading h1').textContent = text; }, text);
      await rename('x'.repeat(80));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 1280, height: 800 });
      await rename('URL Parser');
      assert.ok(await page.evaluate(() => document.querySelector('.tool-heading > button').getBoundingClientRect().left > document.querySelector('.tool-heading .page-title').getBoundingClientRect().right));
    },
  },
  {
    tool: 'csv-chart',
    name: 'the names under a chart are whole dates or marked as cut',
    async run({ open }) {
      const session = await open({ init: () => {
        const draw = CanvasRenderingContext2D.prototype.fillText;
        window.names = [];
        CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
          if (this.canvas.isConnected) window.names.push({ text, start: x - (this.textAlign === 'center' ? this.measureText(text).width / 2 : 0), end: x + this.measureText(text).width / (this.textAlign === 'center' ? 2 : 1), y });
          draw.call(this, text, x, y);
        };
      } }), { page } = session;
      const drawn = async (names, mode) => {
        await page.evaluate(() => { window.names = []; });
        await session.runTool('csv-chart', { input: 'name,value\n' + names.map((name, i) => `${name},${i + 1}`).join('\n'), column: 'value', label: 'name', mode });
        return page.evaluate((mode) => (mode === 'Pie' ? window.names.filter(({ start }) => start > 400) : window.names.filter(({ y }) => y > 300)), mode);
      };
      const days = Array.from({ length: 31 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
      for (const mode of ['Bar', 'Line', 'Scatter']) for (const count of [5, 9, 31]) {
        const names = await drawn(days.slice(0, count), mode), texts = names.map(({ text }) => text);
        assert.ok(texts.length >= 5 && texts.every((text) => days.includes(text)) && new Set(texts).size === texts.length, `${mode} ${count}: ${texts}`);
        names.forEach(({ start, end }, i) => assert.ok(start >= 0 && end <= 720 && (!i || start > names[i - 1].end), `${mode} ${count}: ${JSON.stringify(names)}`));
      }
      const long = 'Repairs of the roof and of both chimneys of the house in the old town';
      // A legend entry that has no room in one line goes on in the next.
      const legend = await drawn([long, 'Rent'], 'Pie');
      assert.ok(legend.map(({ text }) => text).join(' ') === `${long} Rent` && legend.length > 2 && legend.every(({ end }) => end <= 720), JSON.stringify(legend));
    },
  },
  {
    tool: 'zip-tool',
    name: 'the next tool gets the text of unpacked files, not the list of their names',
    async run({ open }) {
      const { packageFiles } = await import('../../../src/tools/files.js');
      const packed = await packageFiles([{ name: 'data.json', blob: new Blob(['{"city":"Oslo"}']) }], 'data');
      const session = await open(), { page } = session;
      await session.runTool('zip-tool', { files: { name: 'data.zip', mimeType: 'application/zip', buffer: Buffer.from(await packed.blob.arrayBuffer()) } });
      await press(page, 'send-to');
      await page.locator('#send-to-panel [data-send-to][data-kind="text"]').first().click();
      const input = page.locator('#tool-form textarea').first();
      await page.waitForFunction(() => /Oslo|Entry/.test(document.querySelector('#tool-form textarea')?.value));
      assert.equal(await input.inputValue(), '{"city":"Oslo"}');
    },
  },
  {
    tool: 'text-diff',
    name: 'the comparison itself is copied and handed over, with its marks',
    async run({ open }) {
      const session = await open(clipboard), { page } = session;
      const before = 'Pay 100 euros by Monday.\nThanks', after = 'Pay 250 euros by Friday.\nThanks';
      const lines = '-Pay 100 euros by Monday.\n+Pay 250 euros by Friday.\n Thanks';
      for (const [id, values, expected] of [
        ['text-diff', { mode: 'Words' }, 'Pay [-100-]{+250+} euros by [-Monday-]{+Friday+}.\nThanks'], ['text-diff', { mode: 'Lines' }, lines], ['diff-checker', { mode: 'Lines' }, lines], ['markdown-diff', { mode: 'Lines' }, lines],
      ]) {
        await session.runTool(id, { before, after, ...values });
        assert.equal(await copied(page, () => press(page, 'copy')), expected, id);
      }
      await press(page, 'send-to');
      await page.locator('#send-to-panel [data-send-to][data-kind="text"]').first().click();
      await page.waitForFunction(() => /^-Pay|Added/.test(document.querySelector('#tool-form textarea')?.value));
      assert.equal(await page.locator('#tool-form textarea').first().inputValue(), lines);
    },
  },
  {
    tool: 'markdown-editor',
    name: 'the columns of a Markdown table are aligned as written, and the count of its rows is not printed',
    async run({ open }) {
      const session = await open(), { page } = session, { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const input = '# Numbers\n\n| Region | Revenue | Note | Plain |\n| :--- | ---: | :-: | --- |\n| North | 1,200 | x | a |\n| South | 9 | y | b |';
      const aligned = (scope) => page.evaluate((scope) => [...document.querySelectorAll(`${scope} tr`)].map((row) => [...row.cells].map((cell) => getComputedStyle(cell).textAlign.replace(/^-\w+-/, '')).join()), scope);
      for (const id of ['markdown-editor', 'markdown-preview', 'markdown-to-html']) {
        await session.runTool(id, { input });
        assert.deepEqual(await aligned('#result'), Array(3).fill('left,right,center,left'), id);
      }
      await session.openTool('text-suite');
      await page.locator('[data-editor]').fill(input);
      await page.locator('[data-mode-preview]').click();
      await page.locator('[data-preview-view] td').first().waitFor();
      assert.deepEqual(await aligned('[data-preview-view]'), Array(3).fill('left,right,center,left'));
      await session.runTool('markdown-editor', { input });
      assert.equal(await count(page), '2 of 2 rows');
      const sheet = await (await getDocument({ data: new Uint8Array(await page.pdf({ format: 'A4' })), verbosity: 0 }).promise).getPage(1);
      const text = (await sheet.getTextContent()).items.map((item) => item.str).join(' ');
      assert.ok(text.includes('Revenue') && text.includes('1,200'), text);
      assert.doesNotMatch(text, /of 2 rows/);
      // The table of a result keeps the count, because the filter may have left some rows out.
      await session.runTool('csv-studio', { input: 'a,b\n1,2' });
      const table = await (await getDocument({ data: new Uint8Array(await page.pdf({ format: 'A4' })), verbosity: 0 }).promise).getPage(1);
      assert.match((await table.getTextContent()).items.map((item) => item.str).join(' '), /1 of 1 rows/);
    },
  },
  {
    tool: 'hexdump-viewer',
    name: 'the lines of a hex dump and of a drawn table do not break, and all of them are printed',
    async run({ open }) {
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const table = 'name,description,city\nAda,"A long description of the person here",Paris\nLin,"short",Oslo';
      for (const width of [1280, 390]) {
        const session = await open({ viewport: { width, height: 900 } }), { page } = session;
        for (const [id, input] of [['hexdump-viewer', 'Hello'], ['hexdump-viewer', 'Hello é 0123456789 abcdefghijklmnopqrstuvwxyz'], ['ascii-table', table]]) {
          const { text } = await session.runTool(id, { input });
          const box = await page.locator('#result .text-output').evaluate((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return { shown: new Set([...range.getClientRects()].map((part) => Math.round(part.top))).size, reachable: node.scrollWidth <= node.clientWidth || getComputedStyle(node).overflowX === 'auto', page: document.documentElement.scrollWidth };
          });
          assert.deepEqual(box, { shown: text.trimEnd().split('\n').length, reachable: true, page: width }, `${id} at ${width}`);
        }
        // On paper nothing can be scrolled.
        const sheet = await (await getDocument({ data: new Uint8Array(await page.pdf({ format: 'A4' })), verbosity: 0 }).promise).getPage(1);
        const items = (await sheet.getTextContent()).items.filter((item) => item.str.trim());
        assert.ok(items.every((item) => item.transform[4] + item.width <= sheet.view[2]) && items.some((item) => item.str.includes('Paris')), JSON.stringify(items.map((item) => item.str)));
        // Other text still breaks at the edge.
        await session.runTool('case-converter', { input: 'many words '.repeat(60) });
        assert.ok(await page.locator('#result .text-output').evaluate((node) => node.scrollWidth <= node.clientWidth));
      }
    },
  },
  {
    tool: 'toml-converter',
    name: 'the mark below a quoted line stands below the place that it means',
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.runTool('toml-converter', { input: 'a = \nb=1' });
      const message = await page.locator('#result .error').textContent();
      assert.equal(message.trimEnd(), 'Invalid TOML document: invalid value\n\n1:  a = \n        ^\n2:  b=1');
      const [mark, before, fits] = await page.locator('#result .error').evaluate((node) => {
        const leaf = (node.querySelector('.quoted-lines') ?? node).firstChild, text = leaf.data, at = text.indexOf('^'), range = document.createRange();
        const box = (index) => { range.setStart(leaf, index); range.setEnd(leaf, index + 1); const { left, right, top } = range.getBoundingClientRect(); return { left, right, top }; };
        // The missing value would begin behind the space after the = sign.
        return [box(at), box(text.indexOf('1:  a') + at - text.lastIndexOf('\n', at) - 2), node.scrollWidth <= node.clientWidth];
      });
      assert.ok(Math.abs(mark.left - before.right) < 1 && mark.top > before.top + 5, JSON.stringify([mark, before]));
      assert.ok(fits);
      // Messages without such a mark stay as they are.
      await session.runTool('json-formatter', { input: '{"a":1,\n"b" 2}' });
      assert.equal(await page.locator('#result .error .quoted-lines').count(), 0);
    },
  },
  {
    tool: 'sort-lines',
    name: 'a result with a date in German, Spanish or Japanese form offers the calendar button',
    async run({ open }) {
      const session = await open(), { page } = session, button = page.locator('.result-tools [data-action="ics-export"]').first();
      for (const date of ['24.12.2026', '3. Januar 2027', '3 de enero de 2027', '2026/12/24']) {
        await session.runTool('sort-lines', { input: `Abgabe\n${date}` });
        await button.waitFor();
        await session.runTool('sort-lines', { input: 'Abgabe\n12 boxes 2024' });
        assert.equal(await button.isVisible(), false);
      }
      // The button of the result before is gone when the new result is there, also when that one holds something like a date.
      await page.addInitScript(() => {
        window.shown = [];
        new MutationObserver(() => {
          const button = document.querySelector('.result-tools [data-action="ics-export"]'), text = document.querySelector('#result .text-output')?.textContent;
          if (button && !button.hidden && text) window.shown.push(text);
        }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
      });
      await session.runTool('sort-lines', { input: 'Abgabe 24.12.2026' });
      await button.waitFor();
      await session.runTool('sort-lines', { input: 'only 2026-02-30' });
      await page.waitForTimeout(300);
      assert.deepEqual([...new Set(await page.evaluate(() => window.shown))], ['Abgabe 24.12.2026']);
    },
  },
  {
    tool: 'yaml-json',
    name: 'a message with quoted lines stays inside its panel, and only these lines scroll',
    async run({ open }) {
      const cases = [
        ['yaml-json', 'description: a service that listens on port 8080: and answers every request of the network\nd: 1'],
        ['toml-converter', 'title = "The quick brown fox jumps over the lazy dog"\nowner = Ada Lovelace of London, and her many friends in the town\nb=1'],
        ['css-formatter', '.card, .panel, .box, .tile { background: linear-gradient(90deg, red, blue) '], ['mermaid-studio', 'graph TD\n A-->\n'],
      ];
      const measured = (page, box) => page.locator(box).first().evaluate((node) => {
        const quoted = node.querySelector('.quoted-lines'), panel = (node.closest('.tool-panel, #recipe-result, #recipe-log') ?? node.parentElement).getBoundingClientRect(), whole = document.createRange();
        whole.selectNodeContents(node);
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), outside = [];
        while (texts.nextNode()) if (!quoted?.contains(texts.currentNode)) {
          whole.selectNodeContents(texts.currentNode);
          if ([...whole.getClientRects()].some(({ right }) => right > panel.right)) outside.push(texts.currentNode.data);
        }
        return { inside: node.getBoundingClientRect().right <= panel.right, outside, scrolls: quoted ? quoted.scrollWidth > quoted.clientWidth && getComputedStyle(quoted).overflowX === 'auto' : null, quoted: quoted?.textContent, page: document.documentElement.scrollWidth - innerWidth };
      });
      for (const width of [1280, 390]) {
        const session = await open({ viewport: { width, height: 900 } }), { page } = session;
        for (const [id, input] of cases) {
          await session.runTool(id, { input });
          const { quoted, ...box } = await measured(page, '#result .error');
          assert.match(quoted, /\^/, id);
          assert.deepEqual(box, { inside: true, outside: [], scrolls: id !== 'mermaid-studio', page: 0 }, `${id} at ${width}`);
          if (id === 'mermaid-studio') assert.doesNotMatch(quoted, /Expecting/);
        }
        await page.goto(session.origin + '/#/recipes');
        await page.locator('[data-step-tool="0"]').selectOption('toml-converter');
        await page.locator('#recipe-input').fill(cases[1][1].replace('friends', 'friends and all of their relatives'));
        await page.locator('[data-recipe-run-draft]').click();
        for (const box of ['#recipe-result .error, #recipe-log li:has(.quoted-lines)', '#recipe-log li:has(.quoted-lines), #recipe-result .error']) {
          await page.locator(box).first().waitFor();
          const { quoted, ...shown } = await measured(page, box);
          assert.match(quoted, /\^/);
          assert.deepEqual([shown.inside, shown.outside, shown.page], [true, [], 0], `recipe at ${width}`);
        }
      }
    },
  },
  {
    tool: 'image-to-ascii',
    name: 'pictures made of characters keep their lines, and numbered lists and notes break at the edge',
    async run({ open }) {
      const files = { name: 'gray.png', mimeType: 'image/png', buffer: execFileSync('magick', ['-size', '320x240', 'gradient:black-white', 'png:-']) };
      const long = 'words that make a long line of text '.repeat(7);
      for (const width of [1280, 390]) {
        const session = await open({ viewport: { width, height: 900 } }), { page } = session;
        const shown = () => page.locator('#result .text-output').evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return { rows: new Set([...range.getClientRects()].map((part) => Math.round(part.top))).size, lines: node.textContent.replace(/\n$/, '').split('\n').length, wide: node.scrollWidth > node.clientWidth, page: document.documentElement.scrollWidth - innerWidth };
        });
        for (const [id, lines] of [['image-to-ascii', 30], ['braille-art-converter', 38]]) {
          await session.runTool(id, { files });
          assert.deepEqual(await shown(), { rows: lines, lines, wide: true, page: 0 }, `${id} at ${width}`);
        }
        for (const input of [`1.  ${long}\n2.  second ${long}\n3.  the third ${long}`, `20261224 10 30 ${long}${long}`, '1000000 2000 3000 4500 '.repeat(30), `From:  ${long}\nText:  other ${long}`]) {
          await session.runTool('sort-lines', { input });
          const { rows, lines, wide } = await shown();
          assert.ok(!wide && rows > lines * 2, `${input.slice(0, 40)} at ${width}`);
        }
      }
    },
  },
  {
    tool: 'tar-browser',
    name: 'files of an archive keep their date in the next tool',
    async run({ open }) {
      const { tools } = await import('../../../src/tools/files.js'), taken = new Date(2021, 4, 6, 2, 8, 10).getTime();
      const { files: [tar] } = await tools['tar-tool'].run({ mode: 'Create', gzip: true, name: 'few', files: ['a.txt', 'b.txt'].map((name) => new File([name], name, { lastModified: taken })) }, { progress() {} });
      const session = await open(), { page } = session;
      await session.runTool('tar-browser', { files: { name: tar.name, mimeType: 'application/gzip', buffer: Buffer.from(await tar.blob.arrayBuffer()) }, extract: true });
      await page.locator('[data-send-output]').first().selectOption('zip-create');
      const second = page.locator('.second-tool');
      await page.waitForFunction(() => /b\.txt/.test(document.querySelector('.second-tool')?.textContent));
      await second.locator('form button[type=submit], form #run').first().click();
      const [download] = await Promise.all([page.waitForEvent('download'), second.locator('a.download-link').first().click()]);
      const { ZipReader, BlobReader } = await import('@zip.js/zip.js'), parts = [];
      for await (const part of await download.createReadStream()) parts.push(part);
      const entries = await new ZipReader(new BlobReader(new Blob(parts))).getEntries();
      assert.deepEqual(entries.map(({ filename, lastModDate }) => [filename, lastModDate.getTime()]), [['a.txt', taken], ['b.txt', taken]]);
    },
  },
  {
    tool: 'trim-whitespace',
    name: 'Hebrew and Arabic lines of a result begin at the right, others and tables at the left',
    async run({ open }) {
      const session = await open(), { page } = session;
      // The middle of the letters at two places of a line, and the box that they stand in.
      const places = (box, line, ...at) => page.locator(box).first().evaluate((node, { line, at }) => {
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange(), { left, right } = node.getBoundingClientRect();
        while (texts.nextNode() && !texts.currentNode.data.includes(line));
        const from = texts.currentNode.data.indexOf(line);
        return at.map((place) => { range.setStart(texts.currentNode, from + place); range.setEnd(texts.currentNode, from + place + 1); const one = range.getBoundingClientRect(); return ((one.left + one.right) / 2 - left) / (right - left); });
      }, { line, at });
      for (const line of ['שלום עולם.', 'مرحبا بالعالم.']) {
        await session.runTool('trim-whitespace', { input: `${line}\nplain words.` });
        const [first, stop] = await places('#result .text-output', line, 0, line.length - 1), [start, end] = await places('#result .text-output', 'plain words.', 0, 11);
        assert.ok(first > .9 && stop < first && start < .1 && end > start, JSON.stringify([line, first, stop, start, end]));
        assert.equal(await page.locator('#result .text-output').evaluate((node) => { node.focus(); return node.innerText; }), `${line}\nplain words.`);
      }
      await session.runTool('text-diff', { before: 'שלום עולם.\nשורה', after: 'שלום לכולם.\nשורה' });
      assert.ok((await places('#result .diff-output', 'שורה', 0))[0] > .9);
      // In Chromium the style makes a long line take seconds for every key, so other texts and very long lines do without it.
      const style = () => page.locator('#result :is(.text-output, .diff-output)').first().evaluate((node) => getComputedStyle(node).unicodeBidi);
      await session.runTool('text-diff', { before: 'one\ntwo', after: 'one\nthree' });
      assert.notEqual(await style(), 'plaintext');
      for (const input of ['plain words.', 'שלום ' + 'x'.repeat(150000)]) {
        await session.runTool('trim-whitespace', { input });
        assert.notEqual(await style(), 'plaintext', input.slice(0, 20));
      }
      // A result that is changed by hand gets it when it needs it.
      await session.runTool('trim-whitespace', { input: 'plain words.' });
      await page.locator('#result .text-output').fill('שלום עולם.\nplain words.');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#result .text-output')).unicodeBidi === 'plaintext');
      // The columns of a drawn table keep their order.
      await session.runTool('ascii-table', { input: 'שם,עיר\nעדה,Paris\nLin,אוסלו' });
      const [name, city] = await places('#result .text-output', 'עדה', 0, 'עדה'.length + 3);
      assert.ok(name < city && city < .5, JSON.stringify([name, city]));
    },
  },
];
