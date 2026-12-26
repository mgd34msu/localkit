// Names in charts: different names look different, no number is cut into another one, and the full names can be read at the
// pointer, with the keyboard and as a list.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { driver } from './data-studio-grid.mjs';

export const checks = [];
const check = (tool, name, run) => checks.push({ tool, name, run });

// Notes what is written on any canvas of the page.
const note = () => {
  window.written = [];
  const own = CanvasRenderingContext2D.prototype, { fillText } = own;
  own.fillText = function (text, x, y, ...rest) { window.written.push({ text, x: Math.round(x), y: Math.round(y) }); return fillText.call(this, text, x, y, ...rest); };
};
const written = page => page.evaluate(() => window.written.map(({ text }) => text));
const listed = page => page.locator('.chart-names li bdi').allTextContents();
const names = Array.from({ length: 4 }, (_, i) => `Quarterly revenue report for the northern region, part ${i + 1} 250 000`);
const csv = 'name,value\n' + names.map((name, i) => `"${name}",${i + 1}`).join('\n');
const allIn = (texts, wanted) => { const all = texts.join(' '); for (const name of wanted) assert.ok(all.includes(name), `${name} is not there: ${all}`); };

check('csv-chart', 'long names that begin alike are written whole under bars and in the legend of a pie', async ({ open }) => {
  const session = await open({ init: note, plainHttp: true });
  for (const mode of ['Bar', 'Pie']) {
    await session.runTool('csv-chart', { input: csv, mode });
    const page = session.page;
    allIn(await written(page), names);
    assert.deepEqual(await listed(page), names.map((name, i) => `${name}: ${i + 1}`));
    assert.equal(await page.locator('.chart-names summary').textContent(), 'Names in this chart (4)');
    // The picture that is offered holds the lines, too, so it is higher than one with short names.
    const height = await page.locator('canvas.chart').evaluate(canvas => canvas.height);
    const png = await page.evaluate(async () => { const blob = await (await fetch(document.querySelector('a.download-link').href)).blob(), picture = await createImageBitmap(blob); return [picture.width, picture.height]; });
    assert.deepEqual(png, [720, height]);
    if (mode === 'Bar') assert.ok(height > 340, String(height));
  }
});

check('csv-chart', 'the full name is read with the pointer and with the arrow keys', async ({ open }) => {
  const session = await open({ viewport: { width: 390, height: 844 }, plainHttp: true });
  await session.runTool('csv-chart', { input: csv, mode: 'Bar' });
  const page = session.page, chart = page.locator('canvas.chart'), tip = page.locator('.chart-tip');
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * .93, box.y + box.height * .5);
  await tip.waitFor();
  assert.equal(await tip.textContent(), `${names[3]}: 4`);
  await chart.focus();
  await page.keyboard.press('Home');
  assert.equal(await tip.textContent(), `${names[0]}: 1`);
  await page.keyboard.press('ArrowRight');
  assert.equal(await tip.textContent(), `${names[1]}: 2`);
  assert.equal(await page.locator('#result .chart-said').textContent(), `${names[1]}: 2`);
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  // A Mac with a mouse shows a scrollbar beside the page.
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
});

check('sankey-generator', 'long names of the nodes stay apart and whole', async ({ open }) => {
  const session = await open({ init: note });
  const targets = ['ייצוא נתונים לאזור הצפוני של החברה, חלק ראשון', 'ייצוא נתונים לאזור הצפוני של החברה, חלק שני'];
  await session.runTool('sankey-generator', { input: names.map((name, i) => `${name} > ${targets[i % 2]} > ${i + 3}`).join('\n') });
  const texts = await written(session.page);
  // Each name stands in one line or in several that follow each other. The total comes behind it.
  allIn(texts, names);
  allIn(texts.map(text => text.replace(/[\u2068\u2069]/g, '')), targets);
  const found = await listed(session.page);
  allIn(found, [...names, ...targets]);
});

check('json-graph-viewer', 'keys that begin alike stay apart, and a long number is not cut', async ({ open }) => {
  const session = await open({ init: note });
  await session.runTool('json-graph-viewer', { input: '{"configuration_value_alpha":1,"configuration_value_beta":2,"price_2026000000000000000":3}' });
  const texts = await written(session.page);
  const cut = texts.filter(text => text.startsWith('configurati') && text.includes('…'));
  assert.equal(new Set(cut).size, 2, texts.join(' / '));
  assert.ok(texts.every(text => !/2026\d*…|…\d+0000/.test(text)), texts.join(' / '));
  allIn(texts, ['configuration_value_alpha', 'configuration_value_beta', 'price_2026000000000000000']);
  assert.ok((await listed(session.page)).includes('price_2026000000000000000: 3'));
});

check('folder-size-report', 'files of the same or of alike names have their own labels in a treemap', async ({ open, fixtures }) => {
  const folder = await fixtures(), root = join(folder, 'treemap');
  const files = { 'a/readme.md': 900, 'b/readme.md': 800, 'report_2026-01-05_as_sent_to_the_board.pdf': 700, 'report_2026-01-06_as_sent_to_the_board.pdf': 650 };
  const { mkdir } = await import('node:fs/promises');
  for (const sub of ['a', 'b']) await mkdir(join(root, sub), { recursive: true });
  for (const [name, size] of Object.entries(files)) await writeFile(join(root, name), 'x'.repeat(size));
  const session = await open({ init: note }), page = await session.openTool('folder-size-report');
  await page.selectOption('#tool-form [name="mode"]', 'Treemap');
  await page.locator('#tool-form input[type=file]').first().setInputFiles(root);
  await page.click('#tool-form button[type=submit]');
  await page.locator('.chart-names').waitFor();
  const all = (await written(page)).join('');
  for (const name of ['a/readme.md', 'b/readme.md', '2026-01-05', '2026-01-06']) assert.ok(all.includes(name), `${name} is not there: ${all}`);
  assert.deepEqual((await listed(page)).map(text => text.replace(/^treemap\//, '')), Object.entries(files).map(([name, size]) => `${name}: ${size} bytes`));
});

check('data-suite', 'the chart of Data Studio on a phone tells long names apart, also in its PNG, and is read with the keyboard', async ({ open }) => {
  const session = await open({ init: note, plainHttp: true, viewport: { width: 390, height: 844 } });
  const page = await session.openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  const studio = driver(page), chart = page.locator('[data-chart]');
  const many = Array.from({ length: 31 }, (_, i) => `Customer satisfaction survey of the northern branch office number ${i + 1} in the year 2026`);
  await studio.load('name,value\n' + many.map((name, i) => `"${name}",${i + 1}`).join('\n'));
  await page.click('[data-data-tool="chart"]');
  await page.selectOption('[data-chart-cat]', '0');
  await page.selectOption('[data-chart-val]', '1');
  await page.fill('[data-chart-title]', '1 250 000 inhabitants of the northern coast and of the islands around it, by branch office');
  for (const type of ['bar', 'pie']) {
    await page.selectOption('[data-chart-type]', type);
    await page.evaluate(() => { window.written = []; });
    await page.click('[data-chart-draw]');
    const texts = await written(page);
    assert.ok(texts.join(' ').includes('1 250 000 inhabitants of'), texts.join(' '));
    // What is written for a name and is not all of it stands for one name only, and all of that name is listed below.
    const cuts = [...new Set(texts.filter(text => text.startsWith('…') || text.endsWith('…')))];
    for (const cut of cuts) {
      const parts = cut.split('…').filter(Boolean), found = many.filter(name => parts.every(part => name.includes(part)) && (cut.endsWith('…') || name.endsWith(parts.at(-1))));
      assert.equal(found.length, 1, `${cut}: ${found}`);
      assert.ok(texts.join(' ').includes(found[0]), `${found[0]} is not listed in the picture`);
    }
    assert.ok(type === 'pie' || cuts.length > 1, texts.join(' / '));
  }
  await page.selectOption('[data-chart-type]', 'bar');
  await page.click('[data-chart-draw]');
  await chart.focus();
  await page.keyboard.press('End');
  assert.equal(await page.locator('.chart-tip').textContent(), `${many[30]}: 31`);
  assert.deepEqual(await listed(page), many.map((name, i) => `${name}: ${i + 1}`));
  const height = await chart.evaluate(canvas => canvas.height);
  assert.ok(height > 340, String(height));
  await page.click('[data-chart-png]');
  await page.locator('[data-export-links] a').waitFor({ state: 'attached' });
  assert.deepEqual(await page.evaluate(async () => { const picture = await createImageBitmap(await (await fetch(document.querySelector('[data-export-links] a').href)).blob()); return [picture.width, picture.height]; }), [760, height]);
  // Short names give the picture its usual height again, and another sheet has no list of the old one.
  await studio.load('name,value\nJan,1\nFeb,2');
  await page.selectOption('[data-chart-cat]', '0');
  await page.selectOption('[data-chart-val]', '1');
  await page.fill('[data-chart-title]', '');
  await page.click('[data-chart-draw]');
  assert.deepEqual([await chart.evaluate(canvas => canvas.height), await listed(page)], [340, ['Jan: 1', 'Feb: 2']]);
  assert.deepEqual(session.log, []);
});
