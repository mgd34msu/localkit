// What a page does with files, results and recipes: drops on Studios and Recipes, choices that stay in a chain, text files
// in old encodings, and the entries of Your Files.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';

const upload = (name, content, mimeType = '') => ({ name, mimeType, buffer: Buffer.from(content) });
const latin1 = (name, text, type) => upload(name, Buffer.from(text, 'latin1'), type);
async function zipOf(files) {
  const writer = new ZipWriter(new BlobWriter());
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
  return Buffer.from(await (await writer.close()).arrayBuffer());
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');

const show = async (session, route = '') => {
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/#/${route}`);
  await session.page.waitForSelector('#main > *');
  return session.page;
};
async function withStored(session, values, route) {
  const page = await show(session);
  await page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
  return show(session, route);
}
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const recipe = (title, ...steps) => ({ id: 'custom-' + title, title, text: title, glyph: 'cyan', icon: 'layers', steps: steps.map((step) => ({ kind: 'auto', values: {}, ...step })) });
const recipesPage = (session, ...recipes) => withStored(session, { preferences: { recipes } }, 'recipes');
// Runs a stored recipe on the Recipes page and returns its log and its result.
async function runRecipe(page, title, { text, files } = {}) {
  if (text != null) await page.fill('#recipe-input', text);
  if (files) await page.setInputFiles('#recipe-files', files);
  await page.locator('.recipe-row', { hasText: title }).first().locator('[data-recipe-run]').click();
  await page.waitForFunction(() => /^(?:Done|Failed)/m.test(document.querySelector('#recipe-log')?.innerText || ''), null, { timeout: 40000 });
  return page.evaluate(() => ({ log: document.querySelector('#recipe-log').innerText, result: document.querySelector('#recipe-result').innerText }));
}
const route = (page) => page.evaluate(() => location.hash);
// The messages of the page in the order in which they appear.
const listen = (page) => page.evaluate(() => {
  window.said = [];
  new MutationObserver(() => { const text = document.querySelector('#notice:not([hidden])')?.textContent; if (text && text !== window.said.at(-1)) window.said.push(text); }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
const says = async (page, pattern, timeout = 15000) => {
  await page.waitForFunction((source) => window.said.some((text) => new RegExp(source).test(text)), pattern.source, { timeout }).catch(async () => assert.match((await page.evaluate(() => window.said)).join(' | ') || 'no message', pattern));
};
// Files that are dropped on or pasted into an element, from outside of the browser.
const give = (page, type, selector, files) => page.evaluate(([kind, target, list]) => {
  const data = new DataTransfer();
  for (const { name, mimeType, base64 } of list) data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type: mimeType }));
  const options = { bubbles: true, cancelable: true };
  const event = kind === 'paste' ? new ClipboardEvent(kind, { ...options, clipboardData: data }) : new DragEvent(kind, { ...options, dataTransfer: data });
  (document.querySelector(target) || document.querySelector('#tool-widget')).dispatchEvent(event);
}, [type, selector, files.map(({ name, mimeType, buffer }) => ({ name, mimeType, base64: buffer.toString('base64') }))]);
const press = async (page, pane = 0) => {
  const run = page.locator('#tool-form #run').nth(pane);
  await run.click();
  await page.waitForFunction((at) => { const form = document.querySelectorAll('#tool-form')[at], result = document.querySelectorAll('#result')[at]; return !form.hasAttribute('aria-busy') && !result.querySelector('.result-empty') && result.firstElementChild; }, pane);
};
const resultOf = (page, pane = 0) => page.locator('#result').nth(pane).innerText();
const valueOf = (page, name, pane = 0) => page.evaluate(([field, at]) => document.querySelectorAll('#tool-form')[at].elements.namedItem(field).value, [name, pane]);
const filesOf = (page, pane = 0) => page.locator('#tool-form').nth(pane).locator('[data-selected] > div > span').allInnerTexts();
const check = (tool, name, run, options = {}) => ({ tool, name, timeout: 90000, async run({ open, fixtures }) { await run(await open(options), { open, fixtures }); } });

export const checks = [
  check('studios', 'a Studio stays open when a file is pasted or dropped that it does not take', async (session) => {
    for (const [id, takes] of [['vector-suite', 'SVG files'], ['data-suite', 'CSV, TSV, JSON']]) for (const type of ['paste', 'drop']) {
      const page = await show(session, `tool/${id}`);
      await page.waitForSelector('#tool-widget input[type="file"]', { state: 'attached' });
      await listen(page);
      await give(page, type, '#tool-widget > *', [upload('green.png', PNG, 'image/png')]);
      await says(page, new RegExp(`cannot open green\\.png here\\. It takes ${takes}`));
      assert.equal(await route(page), `#/tool/${id}`);
    }
  }),
  check('video-suite', 'a file dropped on a clip or on the preview of Video Studio is added or refused there', async (session, { fixtures }) => {
    const film = await readFile(join(await fixtures(), 'video.mp4')), page = await show(session, 'tool/video-suite');
    await page.locator('[data-add-clips]').setInputFiles([upload('red.mp4', film, 'video/mp4'), upload('blue.mp4', film, 'video/mp4')]);
    await page.waitForFunction(() => document.querySelectorAll('[data-clip]').length === 2, null, { timeout: 40000 });
    await listen(page);
    for (const target of ['[data-clip="1"]', 'video']) {
      await page.evaluate(() => { window.said.length = 0; });
      await give(page, 'drop', target, [upload('other.txt', 'x', 'text/plain')]);
      await says(page, /cannot open other\.txt here\. It takes videos/);
    }
    await give(page, 'drop', '[data-clip="1"]', [upload('green.mp4', film, 'video/mp4')]);
    await page.waitForFunction(() => document.querySelectorAll('[data-clip]').length === 3, null, { timeout: 40000 });
    assert.equal(await route(page), '#/tool/video-suite');
    const names = await page.locator('[data-clip]').allInnerTexts();
    assert.deepEqual(names.map((text) => text.match(/red|blue|green/)?.[0]), ['red', 'blue', 'green']);
  }),
  check('recipes', 'a generator in a recipe keeps its default setting, which can be changed in the step', async (session) => {
    const page = await recipesPage(session, recipe('PHRASES', { id: 'passphrase-generator' }), recipe('IDS', { id: 'nanoid-generator' }), recipe('LETTERS', { id: 'random-string' }), recipe('ROWS', { id: 'mock-csv' }));
    assert.match((await runRecipe(page, 'PHRASES')).result, /^\w+(?:-\w+){3,}/m);
    for (const [title, result] of [['IDS', /[\w-]{10}/], ['LETTERS', /\w{8}/], ['ROWS', /id,name,email,active/]]) assert.match((await runRecipe(page, title)).result, result);
    await page.locator('.recipe-row', { hasText: 'PHRASES' }).locator('[data-recipe-load]').click();
    await page.locator('.recipe-step-values summary').click();
    const separator = page.locator('[data-step-field="0:separator"]');
    assert.equal(await separator.inputValue(), '-');
    const run = async (value) => {
      await separator.fill(value);
      await page.click('[data-recipe-run-draft]');
      await page.waitForFunction(() => /^(?:Done|Failed)/m.test(document.querySelector('#recipe-log').innerText));
      return page.locator('#recipe-result').innerText();
    };
    assert.match(await run('+'), /^\w+(?:\+\w+){3,}/m);
    assert.match(await run(''), /^[a-z]{12,}$/im);
    assert.match(await run('-'), /^\w+(?:-\w+){3,}/m);
  }),
  check('video-speed', 'Send result offers tools and Studios that open a video, and only those that take the file', async (session, { fixtures }) => {
    const page = await show(session, 'tool/video-speed');
    await page.setInputFiles('#tool-form input[type="file"]', join(await fixtures(), 'video.mp4'));
    await press(page);
    await page.click('[data-action="send-to"]');
    await page.waitForSelector('#send-to-panel button');
    const offered = await page.locator('#send-to-panel [data-kind="files"]').evaluateAll((nodes) => nodes.map((node) => node.dataset.sendTo));
    assert.equal(offered[0], 'video-suite', offered.join());
    assert.ok(offered.some((id) => /^video-(?!suite)/.test(id)), offered.join());
    assert.ok(!offered.some((id) => /image|photo|pdf/.test(id)), offered.join());
    await page.click('[data-send-to="video-suite"]');
    await page.waitForSelector('[data-clip]', { timeout: 40000 });
  }),
  check('tar-tool', 'what the user chose in the next tool of a chain stays', async (session) => {
    let page = await show(session, 'tool/tar-tool?chain=tar-tool');
    await page.setInputFiles('#tool-form [name="files"]', upload('alpha.txt', 'alpha', 'text/plain'));
    await page.locator('#tool-form [name="mode"]').nth(1).selectOption('Browse');
    await press(page);
    await page.waitForFunction(() => /archive\.tar\.gz/.test(document.querySelectorAll('#tool-form')[1].textContent));
    assert.equal(await valueOf(page, 'mode', 1), 'Browse');
    await press(page, 1);
    assert.match(await resultOf(page, 1), /Entries\s+1[\s\S]*alpha\.txt/);

    page = await show(session, 'tool/text-cleaner?chain=base64-file-converter');
    await page.locator('#tool-form [name="input"]').first().fill('hello');
    // The default choice, made by hand.
    const mode = page.locator('#tool-form [name="mode"]').first();
    await mode.selectOption('Base64 to File');
    await mode.selectOption('File to Base64');
    await press(page);
    await page.waitForFunction(() => /input\.txt/.test(document.querySelectorAll('#tool-form')[1].textContent));
    assert.equal(await valueOf(page, 'mode', 1), 'File to Base64');
    await press(page, 1);
    assert.match(await resultOf(page, 1), /aGVsbG8=/);

    page = await show(session, 'tool/text-cleaner?chain=tar-tool');
    await page.locator('#tool-form [name="input"]').first().fill('hello');
    await page.locator('#tool-form [name="mode"]').last().selectOption('Browse');
    await press(page);
    await page.waitForFunction(() => document.querySelectorAll('#result')[1].querySelector('.error'));
    assert.match(await resultOf(page, 1), /passed on no text or file that .* can use with Mode set to Browse\./);
    assert.equal(await valueOf(page, 'mode', 1), 'Browse');
  }),
  check('tar-tool', 'a recipe step for TAR Tool set to Browse opens the archive', async (session) => {
    const page = await recipesPage(session, recipe('PACK AND LIST', { id: 'tar-tool', values: { mode: 'Create' } }, { id: 'tar-tool', values: { mode: 'Browse' } }));
    const { log, result } = await runRecipe(page, 'PACK AND LIST', { files: upload('alpha.txt', 'alpha', 'text/plain') });
    assert.match(log, /^Done\./m);
    assert.match(result, /alpha\.txt/);
  }),
  check('text-cleaner', 'accented letters late in a Windows-1252 file arrive in a recipe', async (session) => {
    const text = 'an ordinary line of text\n'.repeat(300) + '301,Jürgen Müller,Köln';
    const page = await recipesPage(session, recipe('CLEAN', { id: 'text-cleaner' }));
    assert.match((await runRecipe(page, 'CLEAN', { files: latin1('kunden.txt', text) })).result, /301,Jürgen Müller,Köln/);
  }),
  check('home', 'text files in Windows-1252 open with their letters', async (session) => {
    for (const [file, id] of [[latin1('brief.txt', 'Grüße aus Köln'), 'text-analyzer'], [latin1('conf.xml', '<?xml version="1.0" encoding="ISO-8859-1"?><a>Grüße aus Köln</a>'), 'xml-formatter'], [latin1('polish.xml', '<?xml version="1.0" encoding="ISO-8859-2"?><a>Grüße aus \xa3\xf3d\xbc</a>'), 'xml-formatter'], [latin1('app.ini', '[a]\nb=Grüße aus Köln\n'), 'ini-converter']]) {
      const page = await show(session);
      await page.setInputFiles('#universal-file', file);
      await page.waitForFunction((tool) => location.hash === '#/tool/' + tool && document.querySelector('#tool-form [name="input"]')?.value.includes('aus '), id);
      assert.match(await valueOf(page, 'input'), file.name === 'polish.xml' ? /Grüße aus Łódź/ : /Grüße aus Köln/);
    }
  }),
  check('pdf-to-text', 'a tool in its own window keeps file and result when another tool is chained to it', async (session, { fixtures }) => {
    const page = await show(session, 'tool/pdf-to-text?popout=1');
    await page.setInputFiles('#tool-form input[type="file"]', join(await fixtures(), 'document.pdf'));
    await press(page);
    const before = await resultOf(page);
    await page.locator('[data-send-output]').first().selectOption('keyword-extractor');
    await page.waitForSelector('#second-tool #tool-form');
    assert.match(await route(page), /popout=1/);
    assert.deepEqual(await filesOf(page), ['document.pdf']);
    assert.equal(await resultOf(page), before);
    assert.equal(await page.evaluate(() => document.body.classList.contains('popout-mode')), true);
    await page.click('[data-action="split-close"]');
    await page.waitForFunction(() => !document.querySelector('#second-tool'));
    assert.equal(await route(page), '#/tool/pdf-to-text?popout=1');
    assert.equal(await resultOf(page), before);
  }),
  check('home', 'the star keeps a default for the real ending of a name with several dots', async (session, { fixtures }) => {
    const page = await show(session);
    await page.setInputFiles('#universal-file', upload('invoice.2024.pdf', await readFile(join(await fixtures(), 'document.pdf')), 'application/pdf'));
    await page.locator('[data-action="drop-default"]').first().click();
    assert.deepEqual(Object.keys((await stored(page, 'preferences')).defaultTools), ['pdf']);
  }),
  check('your files', 'a run with files adds only these to Your Files, a table or text without a file is still kept', async (session) => {
    const page = await show(session, 'tool/zip-create'), names = async () => (await stored(page, 'your-files') || []).map((row) => row.name).sort();
    await page.setInputFiles('#tool-form input[type="file"]', [upload('a.txt', 'a'), upload('b.txt', 'b')]);
    await press(page);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:your-files'))?.length);
    await page.waitForTimeout(700);
    assert.deepEqual(await names(), ['archive.zip']);
    await show(session, 'tool/word-counter');
    await page.fill('#tool-form [name="input"]', 'one two');
    await press(page);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:your-files')).length === 2);
    assert.deepEqual(await names(), ['archive.zip', 'word-counter-result.txt']);
    await show(session, 'tool/json-formatter');
    await page.fill('#tool-form [name="input"]', '{"a":1}');
    await press(page);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:your-files')).length === 3);
    await page.waitForTimeout(700);
    assert.deepEqual(await names(), ['archive.zip', 'data.json', 'word-counter-result.txt']);
  }),
  check('recipes', 'files dropped on or pasted into the Recipes page become its input', async (session) => {
    const page = await recipesPage(session);
    await listen(page);
    await give(page, 'drop', '#recipe-files', [upload('note.txt', 'one', 'text/plain')]);
    await says(page, /Input of the recipe: note\.txt/);
    assert.equal(await route(page), '#/recipes');
    assert.deepEqual(await page.evaluate(() => [...document.querySelector('#recipe-files').files].map((file) => file.name)), ['note.txt']);
    await give(page, 'paste', '.recipe-list', [upload('a.txt', 'one', 'text/plain'), upload('b.txt', 'two', 'text/plain')]);
    await says(page, /Input of the recipe: a\.txt, b\.txt/);
    assert.equal(await route(page), '#/recipes');
    await page.locator('[data-recipe-clear-files]').waitFor();
  }),
  check('recipes', 'an edit in the result of a recipe is kept when the page is left at once', async (session) => {
    const page = await recipesPage(session);
    await runRecipe(page, 'JSON to XML', { text: '{"a":1}' });
    await page.locator('#recipe-result .text-output').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('EDITED');
    await page.evaluate(() => { location.hash = '#/favorites'; });
    await page.waitForFunction(() => !document.querySelector('[data-recipes-page]'));
    await page.evaluate(() => { location.hash = '#/recipes'; });
    await page.waitForSelector('#recipe-result .text-output');
    assert.match(await page.locator('#recipe-result').innerText(), /EDITED/);
  }),
  check('recipes', 'a number of a step outside of its limits is named as on the page of the tool', async (session) => {
    const page = await recipesPage(session, recipe('TOP', { id: 'keyword-extractor', values: { count: -3 } }));
    const fields = await stored(page, 'preferences');
    assert.equal(fields.recipes[0].steps[0].values.count, -3);
    const { log } = await runRecipe(page, 'TOP', { text: 'apple pear apple plum' });
    // The browser says it in its own words. The second ones are those of Firefox.
    assert.match(log, /Failed: Step 1 \(Keyword Extractor\): [^:]+: (?:Value must be greater than or equal to|Please select a value that is no less than) \d+/);
  }),
  check('home', 'a pipeline says that a step needs a file when it got only text', async (session) => {
    const page = await withStored(session, { preferences: { recipes: [recipe('COUNT THEN PDF', { id: 'word-counter' }, { id: 'pdf-to-text' })] } }, '');
    await page.locator('[data-action="pipeline"][data-recipe="custom-COUNT THEN PDF"]').click();
    await page.fill('#tool-form [name="input"]', 'a b');
    await page.click('#tool-form #run');
    await page.waitForFunction(() => location.hash === '#/tool/pdf-to-text' && document.querySelector('#result .error'));
    assert.match(await resultOf(page), /Step 2 \(PDF to Text\) needs a file, but step 1 passed on only text\./);
  }),
  check('svg-to-png', 'a drawing from Graphviz as text becomes a picture in a recipe', async (session) => {
    const page = await recipesPage(session, recipe('DRAW', { id: 'xml-formatter' }, { id: 'svg-to-png' }));
    const { log } = await runRecipe(page, 'DRAW', { text: '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"\n "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<!-- Generated by graphviz version 12.1.0 (0)\n -->\n<!-- Title: G Pages: 1 -->\n<svg width="62pt" height="44pt" viewBox="0 0 62 44" xmlns="http://www.w3.org/2000/svg"><rect width="40" height="40"/></svg>' });
    assert.match(log, /^Done\./m);
    await page.locator('#recipe-result a[download$=".png"]').waitFor();
  }),
  check('zip-tool', 'a chain and a pipeline say which of several files the next tool uses', async (session) => {
    const archive = upload('two.zip', await zipOf({ 'one.txt': 'one', 'two.txt': 'two' }), 'application/zip');
    let page = await show(session, 'tool/zip-tool?chain=file-inspector');
    await listen(page);
    await page.setInputFiles('#tool-form input[type="file"]', archive);
    await press(page);
    await says(page, /uses one\.txt of the 2 files/);
    page = await withStored(session, { preferences: { recipes: [recipe('MANY', { id: 'zip-tool' }, { id: 'file-inspector', kind: 'files' })] } }, '');
    await listen(page);
    await page.setInputFiles('#universal-file', archive);
    await page.locator('[data-action="drop-pipeline"]', { hasText: 'MANY' }).click();
    await says(page, /Recipe finished: MANY\. File Inspector uses one\.txt of the 2 files\./);
    assert.match(await page.locator('.pipeline-bar').innerText(), /uses one\.txt of the 2 files/);
  }),
  check('meta-tag-generator', 'a pasted web address goes into the field for the address', async (session) => {
    const page = await show(session, 'tool/word-counter');
    await page.evaluate(() => { const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', 'https://example.org/page?x=1'); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); });
    await page.click('[data-paste-tool="meta-tag-generator"]');
    await page.waitForFunction(() => location.hash === '#/tool/meta-tag-generator' && document.querySelector('#tool-form [name="url"]'));
    assert.equal(await valueOf(page, 'url'), 'https://example.org/page?x=1');
    assert.doesNotMatch(await valueOf(page, 'description'), /example\.org/);
  }),
  check('home', 'the other tools for a dropped file stay on offer when a pipeline is started with it', async (session) => {
    const page = await show(session);
    await page.setInputFiles('#universal-file', upload('broken.pdf', '%PDF-1.4 damaged', 'application/pdf'));
    await page.locator('[data-action="drop-pipeline"]', { hasText: 'PDF text to keywords' }).click();
    await page.waitForFunction(() => location.hash === '#/tool/pdf-to-text' && document.querySelector('#result .error'));
    assert.match(await page.locator('.drop-banner:not(.pipeline-bar)').innerText(), /Dropped broken\.pdf/);
    await page.locator('[data-action="drop-alt"]').first().waitFor();
  }),
];
