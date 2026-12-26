// Data tools, converters and business tools through the page: files in other encodings, DuckDB, amounts, PDF from HTML,
// calendar export, wide workbooks and stopping.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { driver } from './data-studio-grid.mjs';

const check = (tool, name, run, options = {}) => ({ tool, name, timeout: 90000, async run({ open }) {
  const session = await open({ plainHttp: true, ...options });
  await run((values, other = tool) => session.runTool(other, values), session);
  assert.deepEqual(session.log.filter(line => line.startsWith('pageerror')), []);
} });
const file = (name, contents, encoding = 'utf8') => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents, encoding) });
const ASSUMED = /not valid UTF-8 and does not name its encoding, so it was read as Windows-1252/;
function pdfWords({ files, error }) {
  assert.equal(error, undefined);
  const folder = mkdtempSync(join(tmpdir(), 'localkit-check-')), path = join(folder, 'a.pdf');
  try {
    writeFileSync(path, files[0].bytes);
    return execFileSync('pdftotext', ['-layout', path, '-']).toString().split(/\s+/).filter(Boolean).slice(0, -1).join(' ');
  } finally { rmSync(folder, { recursive: true }); }
}

export const checks = [
  check('csv-to-json', 'opened files in Windows-1252 and UTF-16 keep their letters in the box and in the result', async (run, session) => {
    for (const [id, name, contents, values] of [
      ['csv-to-json', 'a.csv', 'name;city\nZoë;Köln\n'], ['csv-studio', 'a.csv', 'name;city\nZoë;Köln\n'], ['json-formatter', 'a.json', '{"a":"Köln"}'], ['ndjson-filter', 'a.jsonl', '{"a":"Köln","score":9}\n', { path: '$.a' }],
      ['yaml-studio', 'a.yaml', 'a: Köln\n'], ['toml-converter', 'a.toml', 'a = "Köln"\n'], ['markdown-to-html', 'a.md', '# Köln\n'], ['html-article-extractor', 'a.html', '<p>Köln und so weiter</p>'],
      ['alt-text-checker', 'a.html', '<img src=a alt="Köln">'], ['ics-parser', 'a.ics', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Köln\r\nDTSTART:20260115T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR'], ['compose-analyzer', 'c.yaml', 'services:\n  köln:\n    image: a:1\n'],
    ]) {
      const result = await run({ ...values, files: file(name, contents, 'latin1') }, id);
      assert.match(result.content, /köln/i, id);
      assert.match(result.note, ASSUMED, id);
      if (await session.page.locator('#tool-form [name="input"]').count()) assert.match(await session.page.locator('#tool-form [name="input"]').inputValue(), /köln/i, id);
    }
    assert.match(pdfWords(await run({ files: file('a.txt', 'Köln am Rhein', 'latin1') }, 'text-to-pdf')), /^Köln am Rhein/);
    const wide = await run({ files: file('u.csv', '\ufeffname\tcity\nZoë\tKöln\n', 'utf16le') });
    assert.deepEqual([JSON.parse(wide.text), wide.note], [[{ name: 'Zoë', city: 'Köln' }], undefined]);
  }),
  check('duckdb-explorer', 'nested JSON, uneven CSV files and unclear dates', async run => {
    const user = { name: 'Ada', profile: { bio: 'curly hair :}', tags: ['a]b', "it's"] } };
    const nested = await run({ files: file('posts.json', JSON.stringify([{ id: 1, user }])), query: 'SELECT * FROM data' });
    assert.deepEqual(JSON.parse(nested.table[0][1]), user);
    const short = await run({ files: file('a.csv', 'Name,City,Qty\nAda,Oslo,1\nLin,Rome\nMo,Lima,3\n'), query: 'SELECT * FROM data' });
    assert.deepEqual([short.headers, short.table[1]], [['Name', 'City', 'Qty'], ['Lin', 'Rome', '']]);
    assert.match(short.note, /1 row has fewer cells/);
    const mixed = await run({ files: file('a.csv', 'name,qty\r\nAda,1\nLin,2\r\n'), query: 'SELECT * FROM data' });
    assert.deepEqual([mixed.headers, mixed.table], [['name', 'qty'], [['Ada', '1'], ['Lin', '2']]]);
    const dates = await run({ files: file('a.csv', 'Date,Sales\n01/01/2024,10\n02/01/2024,20\n'), query: 'SELECT * FROM data' });
    assert.equal(dates.table[1][0], '2024-01-02');
    assert.match(dates.note, /read as day\/month\/year, here as 2024-01-02/);
  }),
  check('duckdb-explorer', 'rows with # stay, and uneven files with a title, extra cells or mostly short rows get their columns', async run => {
    for (const [csv, headers, rows, note] of [
      ['id,act\n#1,Ada\n#2,merge\n3,Mo\n', ['id', 'act'], [['#1', 'Ada'], ['#2', 'merge'], ['3', 'Mo']]],
      ['id,name\n1,"Ada #1"\n#2,"x"\n', ['id', 'name'], [['1', 'Ada #1'], ['#2', 'x']]],
      ['a,b\n1,2\n# c\n3,4\n', ['a', 'b'], [['1', '2'], ['3', '4']], /1 line starting with # was left out as a comment/],
      ['Name,City\nAda,Oslo\nLin,Rome,9\nMo,Lima\n', ['Name', 'City', 'col3'], [['Ada', 'Oslo', ''], ['Lin', 'Rome', '9'], ['Mo', 'Lima', '']], /1 row has more cells/],
      ['a,b,c\n1,2\n3,4\n5,6\n', ['a', 'b', 'c'], [['1', '2', ''], ['3', '4', ''], ['5', '6', '']], /3 rows have fewer cells/],
      ['Report 2024\n\nName,City,Qty\nAda,Oslo,1\nLin,Rome\nMo,Lima,3\n', ['Name', 'City', 'Qty'], [['Ada', 'Oslo', '1'], ['Lin', 'Rome', ''], ['Mo', 'Lima', '3']], /left out the first 2 lines/],
    ]) {
      const result = await run({ files: file('a.csv', csv), query: 'SELECT * FROM data' });
      assert.deepEqual([result.error, result.headers, result.table], [undefined, headers, rows], csv);
      if (note) assert.match(result.note, note); else assert.equal(result.note, undefined, csv);
    }
  }),
  check('duckdb-explorer', 'every result of a query is shown, also behind CREATE statements and with ENUM columns', async run => {
    const files = file('a.csv', 'a\n1\n');
    const two = await run({ files, query: 'SELECT 1 AS a; SELECT 2 AS b' });
    assert.deepEqual([two.headers, two.text], [['a'], 'a\n1\n\nb\n2']);
    assert.match(two.note, /gave 2 results/);
    const moods = await run({ files, query: "CREATE TYPE mood AS ENUM ('ok', 'no'); CREATE TABLE t AS SELECT 'no'::mood AS m; INSERT INTO t VALUES ('ok') RETURNING m; -- done" });
    assert.deepEqual([moods.error, moods.headers, moods.table], [undefined, ['m'], [['ok']]]);
  }),
  check('duckdb-explorer', 'results of statements with words such as update and delete in texts and names are shown', async run => {
    const files = file('a.csv', 'act,n\nupdate,1\ndelete,2\nadd,3\n');
    for (const [query, headers, text] of [
      ["SELECT count(*) AS n FROM data WHERE act = 'update'; SELECT 2 AS b", ['n'], 'n\n1\n\nb\n2'],
      ["SELECT 1 AS a; SELECT 'insert' AS b; SELECT act AS \"delete\" FROM data WHERE n = 3", ['a'], 'a\n1\n\nb\ninsert\n\ndelete\nadd'],
      ['WITH a AS (SELECT n AS "update" FROM data WHERE n = 1) SELECT * FROM a; PREPARE p AS SELECT 7 AS s; EXECUTE p', ['update'], 'update\n1\n\ns\n7'],
      ['/* a /* b */ x; */ SELECT 1 AS z; SELECT 2 AS y', ['z'], 'z\n1\n\ny\n2'],
      ['CREATE TABLE r(a INT); PREPARE i AS INSERT INTO r VALUES (2) RETURNING a; EXECUTE i', ['a'], undefined],
      ["CREATE TABLE log(act VARCHAR); INSERT INTO log VALUES ('returning'); PRAGMA threads=1; WITH a AS (SELECT 'merge' AS x) INSERT INTO log SELECT x FROM a; SELECT count(*) AS n FROM log", ['n'], undefined],
    ]) {
      const result = await run({ files, query });
      assert.deepEqual([result.error, result.headers, result.text || undefined], [undefined, headers, text], query);
      if (text) assert.match(result.note, new RegExp(`gave ${text.split('\n\n').length} results`));
      else assert.deepEqual(result.table, [['2']]);
    }
  }),
  { tool: 'data-suite', name: 'the SQL panel shows the last result, whatever words its query holds', timeout: 90000, async run({ open }) {
    const page = await (await open({ plainHttp: true })).openTool('data-suite');
    await page.waitForSelector('[data-cell-r="0"]');
    const studio = driver(page);
    await studio.load('act,n\nupdate,1\ndelete,2\nadd,3\n');
    await page.click('[data-data-tool="sql"]');
    await page.uncheck('[data-sql-replace]');
    const sql = async query => {
      await page.fill('[data-sql]', query);
      await page.click('[data-sql-run]');
      await page.waitForFunction(() => document.querySelector('[data-sql-run]').textContent === 'Run SQL', null, { timeout: 60000 });
      return page.locator('[data-sql-out]').textContent();
    };
    assert.equal(await sql("SELECT 1 AS a; SELECT * FROM data WHERE act='delete'"), '1 row × 2 columns\nact | n\ndelete | 2');
    assert.match(await studio.status(), /gave 2 results, and this is the last one/);
    // The next query reads the table of the grid again, also behind a prepared statement that changes the copy.
    await sql('PREPARE i AS DELETE FROM data WHERE n = 1');
    await sql('EXECUTE i');
    assert.equal(await sql('SELECT count(*) AS n FROM data'), '1 row × 1 column\nn\n3');
  } },
  check('bank-statement-normalizer', 'whole amounts such as 1200.- are positive', async run => {
    const bank = await run({ input: 'Date,Description,Amount\n2026-01-05,Miete,1200.-\n2026-01-06,Kaffee,4.50' });
    assert.match(JSON.stringify(bank.stats), /1,?204\.5/);
    const invoice = await run({ items: 'Beratung, 1, 120.-\nZwei, 2, "1.200.-"', currency: 'CHF' }, 'invoice-generator');
    assert.match(pdfWords(invoice), /120\.00.*2,?400\.00/);
  }),
  check('html-to-pdf', 'names linked pictures and leaves hidden parts out', async run => {
    const html = '<p>before</p><p><img src="http://x.test/y.png" alt="Alt one"></p><p>text <img src="pic.png" alt="Alt two"> more <img src="z.png"></p><p hidden>secret</p><p style="display: none">gone</p>'
      + '<ol><li>one</li><li hidden>never</li><li>two</li></ol><table><tr><td>a</td><td hidden>unseen</td></tr><tr hidden><td>unseen</td></tr><tr><td>e</td></tr></table><p hidden="until-found">findable</p>';
    const result = await run({ input: html });
    assert.equal(pdfWords(result), 'before Alt one text Alt two more 1. one 2. two a e findable');
    assert.match(result.note, /3 pictures are only linked .* 1 without one was left out\. 5 parts that the page hides were left out\.$/);
    assert.match((await run({ input: '<div hidden>secret</div>' })).error, /hides all of its text/);
    // Hidden with "visibility" the place stays: numbers and columns are those that Chromium shows.
    const kept = await run({ input: '<p>Text</p><noscript><img height="1" width="1" src="https://t.test/p?noscript=1"></noscript><noscript>Please turn on JavaScript.</noscript><div style="visibility:hidden">vis <b style="visibility:visible">seen</b></div>'
      + '<ol><li>one</li><li style="visibility:hidden">two</li><li>three</li></ol><table><tr><td>a</td><td style="visibility:hidden">b</td><td>c</td></tr><tr style="visibility:collapse"><td>r</td></tr></table><pre>code<i hidden>no</i></pre>' });
    assert.equal(pdfWords(kept), 'Text seen 1. one 3. three a c code');
    assert.match(kept.note, /excluded\. 7 parts that the page hides were left out\.$/);
  }),
  check('cursor-generator', 'the hotspot can be any point of the picture', async run => {
    const files = { name: 'a.png', mimeType: 'image/png', buffer: execFileSync('magick', ['-size', '1000x600', 'xc:red', 'png:-']) };
    const middle = await run({ files, x: 500, y: 300 });
    assert.deepEqual([middle.error, middle.stats], [undefined, { Size: '128x77', Hotspot: '64 38' }]);
    assert.match((await run({ files, x: 1000, y: 300 })).note, /outside of the image, which has 1000x600 pixels/);
  }),
  check('text-cleaner', 'dates exported from a result end at the time that is given', async (run, { page }) => {
    await run({ input: 'Workshop January 5, 2026, 9:00 AM – 5:00 PM\nCall 2026-01-06 10:30\nFlight 2026-01-07 10:30 UTC - 11:30 PST\nTrain 2026-01-08 10:30 UTC - 11:30 CET' });
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
    const calendar = readFileSync(await download.path(), 'utf8');
    assert.deepEqual(calendar.match(/DT(?:START|END)[^\r\n]*/g), ['DTSTART:20260105T090000', 'DTEND:20260105T170000', 'DTSTART:20260106T103000', 'DTEND:20260106T113000', 'DTSTART:20260107T103000Z', 'DTEND:20260107T193000Z', 'DTSTART:20260108T103000Z', 'DTEND:20260108T113000Z']);
    await page.getByText('Events such as 2026-01-08 10:30 UTC - 11:30 CET last one hour, because the zones of the start and the end are not both known.').first().waitFor(); // It is also shown for a moment at the bottom.
  }),
  check('spreadsheet-studio', 'a workbook with a value in the last column opens', async (run, session) => {
    const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('Data');
    for (let i = 1; i <= 7000; i++) sheet.addRow([i, 'x']);
    sheet.getCell('XFD1').value = 'stray';
    const files = file('a.xlsx', await workbook.xlsx.writeBuffer()), result = await run({ files });
    assert.deepEqual([result.stats.Rows, result.stats.Columns], ['7000', '16384']);
    assert.match(result.note, /16,384 columns wide/);
    assert.ok(result.files[0].bytes.length < 200000);
    // Of a wide sheet the table shows the first columns, and the file holds all of them.
    const small = new ExcelJS.Workbook(), wide = small.addWorksheet('Data');
    for (let i = 1; i <= 100; i++) wide.addRow([i, 'x']);
    wide.getCell('XFD3').value = 'stray';
    const shown = await run({ files: file('b.xlsx', await small.xlsx.writeBuffer()) }), rows = shown.files[0].bytes.toString().trimEnd().split('\n').map(row => row.split(','));
    assert.deepEqual([rows.length, rows[2].length, rows[2].at(-1), rows[99].length], [100, 16384, 'stray', 16384]);
    assert.deepEqual(await session.page.evaluate(() => ['th', 'tbody tr:first-child td'].map(cells => document.querySelectorAll('#result ' + cells).length)), [200, 200]);
    assert.match(await session.page.locator('#result').innerText(), /Preview shows the first 200 of 16,384 columns\./);
    const page = await session.openTool('data-suite');
    await page.waitForSelector('[data-cell-r="0"]');
    const status = async (chosen) => {
      await page.locator('[data-open]').setInputFiles(chosen);
      await page.waitForFunction(() => /^(?:Loaded|Could not)/.test(document.querySelector('#tool-widget [role=status]').textContent));
      return page.locator('#tool-widget [role=status]').textContent();
    };
    assert.match(await status(files), /^Loaded a\.xlsx/);
    assert.match(await status(file('x.ndjson', '{"a":1}\n\n{bad}')), /Line 3: /);
  }),
  check('address-labels', 'Stop ends a long run', async (run, session) => {
    const page = await session.openTool('address-labels');
    await page.locator('#tool-form [name="input"]').evaluate(box => {
      box.value = Array.from({ length: 30000 }, (_, i) => `Name ${i}\nStreet ${i}\nTown`).join('\n\n');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#run');
    // The run gives the page a turn now and then. Stop is pressed in one, and ends the run before many more.
    const turns = await page.evaluate(async () => {
      const result = document.querySelector('#result'), form = document.querySelector('#tool-form'), turn = () => new Promise(done => setTimeout(done));
      for (let i = 0; i < 20; i++) await turn();
      if (!form.hasAttribute('aria-busy')) return 'the run has ended too early';
      document.querySelector('#stop-run').click();
      for (let i = 1; i <= 1000; i++) { await turn(); if (/Stopped/.test(result.textContent) && !form.hasAttribute('aria-busy')) return i; }
      return 'the run goes on';
    });
    assert.ok(turns < 10, String(turns));
  }),
];
