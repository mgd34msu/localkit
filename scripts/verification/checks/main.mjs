// The tool page around a run: presets, chains, links, the run history and the banner of a dropped file, and stored data
// while the server does not answer.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mixedLines, mixedText } from '../pdf-line-samples.mjs';

// Waits until `read` returns something that `accept` likes, and fails with the last value otherwise.
async function until(read, accept, label) {
  const end = Date.now() + 60000;
  let value;
  do {
    value = await read();
    if (accept(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 60));
  } while (Date.now() < end);
  assert.fail(`${label}; last seen: ${JSON.stringify(value)?.slice(0, 300)}`);
}
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const notice = (page) => page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent || '');
const says = (page, pattern) => until(() => notice(page), (text) => pattern.test(text), `the page does not say ${pattern}`);
const route = (page) => page.evaluate(() => location.hash);
const pane = (page, index) => page.locator(`[data-pane="${index}"]:has(h1)`);
const field = (page, name, index = 0) => pane(page, index).locator(`#tool-form [name="${name}"]`);
const run = (page, index = 0) => pane(page, index).locator('#run').click();
const names = (page) => page.locator('#main > * h1').allInnerTexts();
const resultOf = (page, index) => pane(page, index).locator('#result').innerText();
const shows = (page, index, pattern) => until(() => resultOf(page, index), (text) => pattern.test(text), `pane ${index} does not show ${pattern}`);
const note = (page, index) => pane(page, index).locator('[data-outdated]').allInnerTexts().then((all) => all.join());
const notes = (page, index, text) => until(() => note(page, index), (now) => now === text, `the note of pane ${index} is not '${text}'`);
// Answers the questions of the page in turn, a prompt with the given text, and collects them.
async function answers(page) {
  await page.evaluate(() => {
    window.asked = [];
    window.answer = true;
    window.prompt = () => window.typed;
    window.confirm = (text) => { window.asked.push(text); return window.answer; };
  });
  return {
    set: (answer, typed) => page.evaluate(([answer, typed]) => Object.assign(window, { answer, typed }), [answer, typed]),
    asked: () => page.evaluate(() => window.asked.splice(0)),
  };
}
const copiedBy = async (page, act) => {
  await page.evaluate(() => { window.copied = ''; navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await act();
  return until(() => page.evaluate(() => window.copied), Boolean, 'nothing was copied');
};
const custom = 'custom-1700000000000';

// A stream of `parts` packets, as a tuner records them. Cut in front, it begins in the middle of one.
const stream = (parts, cut = 0) => Buffer.concat(Array.from({ length: parts }, () => Buffer.concat([Buffer.from([0x47, 0x40, 0, 0x10]), Buffer.alloc(184, 0xff)]))).subarray(cut);
// Drops or pastes files on the whole page: [{ name, type, text }] or, for bytes, `base64`.
const give = (page, kind, files) => page.evaluate(([kind, files]) => {
  const data = new DataTransfer();
  for (const { name, type, text, base64 } of files) data.items.add(new File([base64 == null ? text : Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type }));
  document.activeElement?.blur();
  const event = kind === 'drop' ? new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }) : new ClipboardEvent('paste', { bubbles: true, cancelable: true });
  // Firefox lets a script make this event only without files.
  if (kind === 'paste') Object.defineProperty(event, 'clipboardData', { value: data });
  document.body.dispatchEvent(event);
}, [kind, files]);

export const checks = [
  {
    tool: 'case-converter',
    name: 'a preset is replaced or deleted only after a question',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('case-converter');
      const { set, asked } = await answers(page), save = page.locator('[data-action="save-preset"]'), remove = page.locator('[data-action="delete-preset"]');
      const presets = async () => Object.fromEntries(Object.entries((await stored(page, 'presets'))['case-converter']).map(([name, { input }]) => [name, input]));
      await field(page, 'input').fill('first text');
      await set(true, 'Snake 李');
      await save.click();
      await says(page, /^Preset saved\.$/);
      assert.deepEqual(await asked(), []);
      await field(page, 'input').fill('second text');
      await set(false, 'Snake 李');
      await save.click();
      const [question] = await until(asked, (all) => all.length > 0, 'the page does not ask before it replaces a preset');
      assert.match(question, /Case Converter already has a preset “Snake 李”/);
      assert.deepEqual(await presets(), { 'Snake 李': 'first text' });
      await set(true, 'Snake 李');
      await save.click();
      await says(page, /^Preset replaced\.$/);
      assert.deepEqual(await presets(), { 'Snake 李': 'second text' });
      await page.locator('#preset-select').selectOption('Snake 李');
      await asked();
      await set(false);
      await remove.click();
      assert.match((await until(asked, (all) => all.length > 0, 'the page does not ask before it deletes a preset'))[0], /Delete the preset “Snake 李” of Case Converter\?/);
      assert.deepEqual(await presets(), { 'Snake 李': 'second text' });
      await set(true);
      await remove.click();
      await says(page, /^Preset deleted\.$/);
      assert.deepEqual(await presets(), {});
      assert.equal(await remove.isDisabled(), true);
    },
  },
  {
    tool: 'home',
    name: 'recipes and collections on the home page are deleted only after a question',
    async run({ open }) {
      const prefs = { collections: { Work: ['word-counter'] }, recipes: [{ id: custom, title: 'My recipe', text: 'x', steps: ['csv-to-json', 'json-to-xml'] }] };
      const init = `localStorage.getItem('localkit:preferences') || (localStorage.setItem('localkit:preferences', ${JSON.stringify(JSON.stringify(prefs))}), localStorage.setItem('localkit:favorites', '["json-formatter"]'))`;
      const { page, origin } = await open({ init });
      await page.goto(origin + '/#/');
      await page.locator('[data-action="delete-recipe"]').waitFor();
      const { set, asked } = await answers(page), kept = async () => { const { recipes, collections } = await stored(page, 'preferences'); return [recipes.length, collections]; };
      for (const [action, question, done, left] of [['delete-recipe', /Delete the recipe “My recipe”\?/, /My recipe.* deleted/, [0, { Work: ['word-counter'] }]], ['delete-collection', /Delete the collection “Work”\?/, /Work.* deleted/, [0, {}]]]) {
        const before = await kept();
        await set(false);
        await page.click(`[data-action="${action}"]`);
        assert.match((await asked())[0] || '', question);
        assert.deepEqual(await kept(), before);
        await set(true);
        await page.click(`[data-action="${action}"]`);
        await says(page, done);
        assert.deepEqual(await kept(), left);
        await asked();
      }
      await page.fill('input[data-collection-name]', 'Own');
      await page.click('[data-action="create-collection"]');
      await says(page, /saved from your favorites/);
      assert.deepEqual(await asked(), []);
      await set(false);
      await page.fill('input[data-collection-name]', 'Own');
      await page.click('[data-action="create-collection"]');
      assert.match((await asked())[0] || '', /already a collection “Own”/);
    },
  },
  {
    tool: 'csv-chart',
    name: 'a result that is only a chart does not count as a tool that has not run',
    async run({ open }) {
      const { page, runTool } = await open({ plainHttp: true });
      await runTool('csv-chart', { input: 'a,b\nx,2\ny,4' });
      await page.locator('[data-action="send-to"]').click();
      const panel = await until(() => page.locator('#send-to-panel:not([hidden])').innerText({ timeout: 1000 }).catch(() => ''), Boolean, 'the panel stays empty');
      assert.doesNotMatch(panel, /^Run (?:a|the) tool first/);
    },
  },
  {
    tool: 'case-converter',
    name: 'a result from the run history says when the form holds other input',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('case-converter?chain=word-counter');
      const earlier = 'This result is for earlier input.', chips = pane(page, 0).locator('[data-run-history]');
      for (const words of ['one two', 'three four five']) {
        await field(page, 'input').fill(words);
        await run(page);
        await until(() => field(page, 'input', 1).inputValue(), (text) => text.toLowerCase().startsWith(words.slice(0, 3)), 'the result is not passed on');
      }
      await chips.last().click();
      await shows(page, 0, /oneTwo/);
      await notes(page, 0, earlier);
      await shows(page, 1, /Characters\s*6/);
      await notes(page, 1, earlier);
      // The newest one belongs to what the form holds.
      await chips.first().click();
      await shows(page, 0, /threeFourFive/);
      await notes(page, 0, '');
      await notes(page, 1, '');
      // So does the oldest one, as soon as the form holds its input again.
      await field(page, 'input').fill('one two');
      await chips.last().click();
      await shows(page, 0, /oneTwo/);
      await notes(page, 0, '');
    },
  },
  {
    tool: 'image-resize',
    name: 'an earlier picture from the run history does not stand beside another file without a note',
    async run({ open, fixtures }) {
      const files = await fixtures(), { page, openTool } = await open();
      await openTool('image-resize?chain=image-convert');
      await field(page, 'files').setInputFiles(join(files, 'chart.png'));
      const chosen = (index) => pane(page, index).locator('[data-selected]').first().innerText();
      let before = '';
      for (const width of ['20', '30', '40']) {
        await field(page, 'width').fill(width);
        await run(page);
        before = await until(() => chosen(1), (text) => text && text !== before, 'the picture is not passed on');
        if (width === '40') break;
        await run(page, 1);
        await until(() => pane(page, 1).locator('#result img').count(), (count) => count === 1, 'the picture is not converted');
        await notes(page, 1, '');
        await until(() => pane(page, 1).locator('#result img').evaluate((node) => node.complete && node.naturalWidth), (shown) => shown === Number(width), 'the earlier picture is still shown');
      }
      await notes(page, 1, 'Image Resizer has a new result. Press Run tool to use it here.');
      await pane(page, 1).locator('[data-run-history]').last().click();
      await until(() => pane(page, 1).locator('#result img').evaluate((node) => node.complete && node.naturalWidth), (width) => width === 20, 'the oldest picture is not shown');
      await notes(page, 1, 'This result is for earlier input.');
    },
  },
  {
    tool: 'image-convert',
    name: 'closing a tool in the middle of a chain leaves the ones behind it with their results',
    async run({ open, fixtures }) {
      const files = await fixtures(), { page, openTool } = await open();
      await openTool('image-resize?chain=image-convert,exif-remover');
      await field(page, 'files').setInputFiles(join(files, 'chart.jpg'));
      const passed = (index) => until(() => pane(page, index).locator('[data-selected]').first().innerText(), Boolean, `pane ${index} gets no file`);
      for (const index of [0, 1, 2]) {
        if (index) await passed(index);
        await run(page, index);
        await until(() => pane(page, index).locator('#result a.download-link').count(), Boolean, `pane ${index} has no result`);
      }
      const all = await names(page), from = await passed(2);
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await until(() => names(page), (now) => now.length === 2, 'the tool is not closed');
      assert.deepEqual(await names(page), [all[0], all[2]]);
      assert.equal(await route(page), '#/tool/image-resize?chain=exif-remover');
      assert.equal(await pane(page, 0).locator('[data-send-output]').inputValue(), 'exif-remover');
      assert.equal(await page.locator('#second-tool h1').innerText(), all[2]);
      assert.equal(await pane(page, 1).locator('#result a.download-link').count(), 1, 'the result of the last tool is gone');
      // It gets the picture of the tool that is before it now.
      await notes(page, 1, `${all[0]} has a new result. Press Run tool to use it here.`);
      assert.notEqual(await passed(1), from);
      await run(page, 1);
      await notes(page, 1, '');
      // Back brings the closed tool into its old place.
      await page.goBack();
      await until(() => names(page), (now) => now.length === 3, 'Back does not open the tool again');
      assert.deepEqual(await names(page), all);
      assert.equal(await pane(page, 2).locator('#result a.download-link').count(), 1, 'the result is gone after Back');
      await notes(page, 2, 'This result is for earlier input.');
      await passed(1);
      await run(page, 1);
      await notes(page, 2, `${all[1]} has a new result. Press Run tool to use it here.`);
    },
  },
  {
    tool: 'csv-to-json',
    name: 'another tool in the middle of a chain keeps the ones behind it, and None says what it closes',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('csv-to-json?chain=json-formatter,json-to-xml');
      await field(page, 'input').fill('name\nZürich');
      await run(page);
      const gets = (index) => until(() => field(page, 'input', index).inputValue(), (text) => /Zürich/.test(text), `pane ${index} gets no text`);
      await gets(1);
      const all = await names(page), send = (index) => pane(page, index).locator('[data-send-output]');
      await send(0).selectOption('json-minifier');
      await until(() => route(page), (now) => now === '#/tool/csv-to-json?chain=json-minifier,json-to-xml', 'the address does not name the new chain');
      await until(() => names(page), (now) => now[1] === 'JSON Minifier' && now[2] === all[2], 'the last tool is gone');
      await gets(1);
      await run(page, 1);
      await until(() => field(page, 'input', 2).inputValue(), (text) => /"Zürich"}/.test(text), 'the new tool does not pass its result on');
      // The one behind the next one takes its place.
      await send(0).selectOption('json-to-xml');
      await until(() => names(page), (now) => now.length === 2, 'the tool in between stays');
      assert.equal(await route(page), '#/tool/csv-to-json?chain=json-to-xml');
      assert.deepEqual(await names(page), [all[0], all[2]]);
      await send(1).selectOption('word-counter');
      await until(() => names(page), (now) => now.length === 3, 'no tool is added at the end');
      await send(0).selectOption('');
      await until(() => names(page), (now) => now.length === 1, 'None closes nothing');
      await says(page, /^JSON to XML and Word Counter were closed\.$/);
    },
  },
  {
    tool: 'case-converter',
    name: 'closing the first of two equal tools closes that one, and what stays keeps its run history',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase?chain=case-converter,case-converter,word-counter');
      await field(page, 'style', 1).selectOption('snake-case');
      await field(page, 'style', 2).selectOption('kebab-case');
      const history = (index) => pane(page, index).locator('[data-run-history]').count();
      for (const words of ['one two', 'three four']) {
        await field(page, 'input').fill(words);
        await run(page);
        await shows(page, 2, new RegExp(words.replace(' ', '-')));
      }
      const before = await until(() => history(2), (count) => count >= 2, 'there are no two entries');
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await until(() => names(page), (now) => now.length === 3, 'no tool is closed');
      assert.equal(await field(page, 'style', 1).inputValue(), 'kebab-case');
      await until(() => resultOf(page, 1), (text) => text === 'three-four', 'the tool that stays does not take the text of the first one');
      // The list has the runs of this tool, not those of the closed one.
      assert.ok([before, before + 1].includes(await history(1)), 'the run history is another one');
      await pane(page, 1).locator('[data-run-history]').last().click();
      await until(() => resultOf(page, 1), (text) => /one-two/.test(text) || text === '', 'the earlier run is one of the closed tool');
      await field(page, 'input').fill('five six');
      await run(page);
      await shows(page, 1, /five-six/);
      await notes(page, 1, '');
      await shows(page, 2, /Characters\s*8/);
    },
  },
  {
    tool: 'csv-to-json',
    name: 'a copied link opens the whole chain and says what it does not hold',
    async run({ open }) {
      const { page, openTool, origin } = await open();
      await openTool('csv-to-json?chain=json-formatter,json-to-xml');
      await field(page, 'input').fill('name\nŁódź');
      const link = await copiedBy(page, () => pane(page, 0).locator('[data-action="copy-link"]').click());
      await says(page, /^Link copied\. It also opens JSON Formatter and JSON to XML, without what is set there\.$/);
      const second = await copiedBy(page, () => pane(page, 1).locator('[data-action="copy-link"]').click());
      await says(page, /It also opens JSON to XML, without what is set there\. It starts with JSON Formatter, not with CSV to JSON\.$/);
      const last = await copiedBy(page, () => pane(page, 2).locator('[data-action="copy-link"]').click());
      await says(page, /^Link copied\. It starts with JSON to XML, not with CSV to JSON\.$/);
      const other = await open();
      const opened = async (address) => {
        await other.page.goto('about:blank');
        await other.page.goto(origin + new URL(address).pathname + new URL(address).hash);
        await other.page.locator('#tool-form').first().waitFor();
        return names(other.page);
      };
      assert.deepEqual(await opened(link), ['CSV to JSON', 'JSON Formatter', 'JSON to XML']);
      assert.equal(await field(other.page, 'input').inputValue(), 'name\nŁódź');
      assert.deepEqual(await opened(second), ['JSON Formatter', 'JSON to XML']);
      assert.deepEqual(await opened(last), ['JSON to XML']);
      // One tool alone is copied as before.
      await openTool('case-converter');
      await field(page, 'input').fill('alone');
      assert.match(await copiedBy(page, () => page.locator('[data-action="copy-link"]').click()), /#\/tool\/case-converter\?d=[\w-]+$/);
      await says(page, /^Copied to clipboard\.$/);
    },
  },
  {
    tool: 'home',
    name: 'the banner of a dropped file names the tool that opened it last before the list of other tools',
    async run({ open, fixtures }) {
      const file = join(await fixtures(), 'document.pdf'), { page, runTool, origin } = await open();
      await runTool('pdf-to-text', { files: file });
      await page.goto(origin + '/#/');
      await page.locator('#universal-file').setInputFiles(file);
      const banner = page.locator('.drop-banner > span').first();
      const text = await until(() => banner.innerText({ timeout: 1000 }).catch(() => ''), Boolean, 'there is no banner');
      assert.match(text.replace(/\s+/g, ' ').trim(), /^Dropped document\.pdf \([\d.]+ KB\), last opened in PDF to Text — also works in:$/);
    },
  },
  {
    tool: 'cbz-creator',
    name: 'a dropped file that cannot be read is named, also when nothing else that was dropped fits',
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('cbz-creator');
      await page.locator('.file-select').first().evaluate((box) => {
        const data = new DataTransfer(), file = (name, read) => ({ isFile: true, isDirectory: false, name, fullPath: '/' + name, file: read });
        const text = file('a.txt', (done) => done(new File(['a'], 'a.txt', { type: 'text/plain' })));
        const folder = { isFile: false, isDirectory: true, name: 'texts', fullPath: '/texts', createReader: () => ({ given: false, readEntries(done) { const list = this.given ? [] : [text]; this.given = true; done(list); } }) };
        const entries = [folder, file('locked.png', (done, fail) => fail(new DOMException('no', 'NotReadableError')))];
        for (const { name } of entries) data.items.add(new File(['x'], name));
        let at = 0;
        DataTransferItem.prototype.webkitGetAsEntry = () => entries[at++ % entries.length];
        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
        box.dispatchEvent(drop);
      });
      await says(page, /The browser could not read locked\.png\./);
      assert.equal(await page.locator('[data-remove-file]').count(), 0);
    },
  },
  {
    tool: 'settings',
    name: 'stored data is listed, exported, deleted, imported and erased while the server does not answer',
    async run({ open }) {
      const { page, runTool } = await open({ plainHttp: true });
      await runTool('json-formatter', { input: '{"a":1}' });
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.locator('[data-action="export-profile"]').waitFor();
      let silent = true; // The server never answers a request for a part of LocalKit, as a computer that was switched off.
      await page.route(/\/assets\//, (request) => (silent ? undefined : request.continue()));
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="export-profile"]').click()]);
      assert.equal(download.suggestedFilename(), 'localkit-profile.json');
      const profile = await readFile(await download.path());
      await page.locator('[data-action="storage-info"]').click();
      const rows = page.locator('[data-action="delete-storage-key"]');
      const count = await until(() => rows.count(), Boolean, 'the list of stored data does not appear');
      await page.locator('[data-key="localkit:usage"]').click();
      await until(() => rows.count(), (now) => now === count - 1, 'the row is not deleted');
      const again = () => until(() => page.evaluate(() => window.stays === undefined && Boolean(document.querySelector('#main'))).catch(() => false), Boolean, 'the page is not loaded again');
      // The page loads itself again after an import and after erasing. That does need the server.
      const reloads = async (act) => {
        silent = true;
        await page.evaluate(() => { window.stays = true; });
        const left = page.waitForRequest((request) => request.isNavigationRequest()).then(() => { silent = false; });
        await act();
        await left;
        await again();
      };
      await reloads(() => page.locator('#profile-import').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: profile }));
      await says(page, /^Profile imported\./);
      await page.locator('[data-action^="erase"]').first().waitFor();
      await reloads(() => page.locator('[data-action^="erase"]').first().click());
      await says(page, /erased\.$/);
      assert.equal(await page.evaluate(() => localStorage.getItem('localkit:draft:json-formatter')), null);
    },
  },
  {
    tool: 'pdf-merge',
    name: 'chosen files can be moved and added to, and are merged in the order of the list',
    async run({ open }) {
      const { page, openTool } = await open({ context: { viewport: { width: 390, height: 844 } } });
      await openTool('pdf-merge');
      const { PDFDocument } = await import('pdf-lib');
      // Each file has a page of its own width, which tells the pages of the result apart.
      const pdf = async (name, width) => {
        const made = await PDFDocument.create();
        made.addPage([width, 300]);
        return { name, mimeType: 'application/pdf', buffer: Buffer.from(await made.save()) };
      };
      const [a, b, c, d, e] = await Promise.all([['a.pdf', 101], ['b.pdf', 102], ['c.pdf', 103], ['d.pdf', 104], ['e.pdf', 105]].map((file) => pdf(...file)));
      const list = page.locator('[data-selected="files"]'), listed = () => list.locator('span').allInnerTexts().then((all) => all.map((name) => name[0]).join(''));
      const press = (name) => list.getByRole('button', { name, exact: true }).click();
      const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.innerText.trim());
      const add = async (...files) => {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 30000 }), press('Add more files')]);
        assert.equal(chooser.isMultiple(), true);
        await chooser.setFiles(files);
      };
      await field(page, 'files').setInputFiles([a]);
      assert.equal(await list.locator('[data-move-file]').count(), 0);
      await add(b, c);
      await until(listed, (now) => now === 'abc', 'files are not added to the list');
      assert.equal(await focused(), 'Add more files');
      assert.equal(await list.getByRole('button', { name: 'Move up a.pdf (1 of 3)' }).isDisabled(), true);
      assert.equal(await list.getByRole('button', { name: 'Move down c.pdf (3 of 3)' }).isDisabled(), true);
      await press('Move up c.pdf (3 of 3)');
      assert.deepEqual([await listed(), await focused()], ['acb', 'Move up c.pdf (2 of 3)']);
      await page.keyboard.press('Enter');
      // Nothing is above the first file, so the focus goes to the other button of the same file.
      assert.deepEqual([await listed(), await focused()], ['cab', 'Move down c.pdf (1 of 3)']);
      const widths = async (expected) => {
        await run(page);
        const link = page.locator('#result a[download]').first();
        await link.waitFor();
        const bytes = await link.evaluate(async (node) => [...new Uint8Array(await (await fetch(node.href)).arrayBuffer())]);
        assert.deepEqual((await PDFDocument.load(Uint8Array.from(bytes))).getPages().map((one) => one.getWidth()), expected);
      };
      await widths([103, 101, 102]);
      await add(d);
      await until(listed, (now) => now === 'cabd', 'a file is not added to the end');
      await list.getByRole('button', { name: 'Remove a.pdf' }).click();
      await press('Move down c.pdf (1 of 3)');
      assert.equal(await listed(), 'bcd');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the list is wider than a phone');
      await field(page, 'files').setInputFiles([e]);
      assert.equal(await listed(), 'e');
      // A field for one file has nothing to order.
      await openTool('eol-fixer');
      await field(page, 'files').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') });
      await page.locator('[data-remove-file]').waitFor();
      assert.equal(await page.locator('[data-add-files], [data-move-file]').count(), 0);
    },
  },
  {
    tool: 'trim-whitespace',
    name: 'Hebrew and Arabic text runs from right to left in the fields, other text from left to right',
    async run({ open }) {
      const { page, openTool } = await open();
      // On which side the first line of the field stands: where the drawn letters begin and end, as a share of its width.
      const drawn = async (name, text) => {
        await field(page, name).fill(text);
        await page.evaluate(() => document.activeElement.blur());
        const picture = (await field(page, name).screenshot({ animations: 'disabled' })).toString('base64');
        const [from, to] = await page.evaluate(async (picture) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + picture;
          await image.decode();
          const { width } = image, height = Math.min(34, image.height - 8), canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(0, 0, width, height), paper = data.slice((width * 6 + 6) * 4, (width * 6 + 6) * 4 + 3), columns = [];
          for (let x = 6; x < width - 6; x++) for (let y = 6; y < height; y++) if (paper.some((value, i) => Math.abs(value - data[(y * width + x) * 4 + i]) > 60)) { columns.push(x / width); break; }
          return [columns[0], columns.at(-1)];
        }, picture);
        return from > 0.5 ? 'right' : to < 0.5 ? 'left' : `from ${from} to ${to}`;
      };
      const hebrew = '\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd', arabic = '\u0645\u0631\u062d\u0628\u0627';
      await openTool('trim-whitespace');
      assert.equal(await drawn('input', `${hebrew}! (1).`), 'right');
      assert.equal(await drawn('input', `(1) ${arabic} a.`), 'right');
      assert.equal(await drawn('input', `a ${hebrew}.\n${hebrew}`), 'left');
      await openTool('git-branch-name');
      assert.equal(await drawn('title', `${hebrew} 12`), 'right');
      assert.equal(await drawn('title', 'Fix 12'), 'left');
    },
  },
  {
    tool: 'word-counter',
    name: 'a tool that answers while typing shows its result for the text of an earlier visit',
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('word-counter');
      await field(page, 'input').fill('alpha beta');
      await shows(page, 0, /Words\s+2/);
      await until(() => stored(page, 'draft:word-counter'), (draft) => draft?.input === 'alpha beta', 'the draft is not stored');
      await page.reload();
      await shows(page, 0, /Words\s+2/);
      assert.equal(await field(page, 'input').inputValue(), 'alpha beta');
      // Nobody pressed Run, so nothing is kept.
      assert.equal((await stored(page, 'gallery'))?.length || 0, 0);
      await page.locator('[data-action="reset-tool"]').click();
      await until(() => field(page, 'input').inputValue(), (value) => value === '', 'the text stays after a reset');
      assert.match(await resultOf(page, 0), /Results appear here/);
      // A tool that waits for Run still does.
      await page.evaluate(() => localStorage.setItem('localkit:draft:json-formatter', '{"input":"{\\"a\\":1}"}'));
      await page.goto(new URL('/#/tool/json-formatter', page.url()).href);
      await until(() => field(page, 'input').inputValue(), (value) => value === '{"a":1}', 'the draft is not shown');
      assert.match(await resultOf(page, 0), /Results appear here/);
    },
  },
  {
    tool: 'wireguard-generator',
    name: 'related tools are those of the same kind first',
    async run({ open }) {
      const { page, openTool } = await open();
      const related = async (tool) => { await openTool(tool); return page.locator('.related h3').allInnerTexts(); };
      const network = await related('wireguard-generator');
      assert.equal(network.length, 6);
      assert.ok(network.includes('Wake-on-LAN Builder') && !network.some((name) => /Docker|Compose|Env/.test(name)), network.join());
      const ssh = await related('ssh-host-generator');
      assert.deepEqual(ssh.slice(0, 3).toSorted(), ['Authorized Keys Linter', 'Known Hosts Hasher', 'SSH Config Resolver']);
      // A small group is filled up with other tools of the category.
      assert.equal(ssh.length, 6);
    },
  },
  {
    tool: 'ipv4-range-expander',
    name: 'a field of one line takes the first line of a longer result, and the page says so',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('ipv4-range-expander');
      await page.locator('[data-send-output]').selectOption('ip-converter');
      await pane(page, 1).waitFor();
      await run(page);
      await until(() => field(page, 'input', 1).inputValue(), (value) => value === '192.168.1.0', 'the lines are joined');
      await says(page, /^IP Address Converter takes one line and uses the first of the 4 lines\.$/);
      await run(page, 1);
      await shows(page, 1, /3232235776/);
    },
  },
  {
    tool: 'word-counter',
    name: 'the shared screen is read from a video that stands in the page, and nothing of it stays there',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('word-counter');
      await page.evaluate(() => {
        window.drawn = [];
        // Safari draws an empty picture of a video that is not in the page or is hidden.
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
          const isVideo = source instanceof HTMLVideoElement, box = isVideo && source.getBoundingClientRect();
          if (isVideo) window.drawn.push(source.isConnected && getComputedStyle(source).visibility === 'visible' && box.width > 0 && box.left >= 0 && box.top >= 0 && getComputedStyle(source).pointerEvents === 'none');
          return isVideo && !window.drawn.at(-1) ? undefined : draw.call(this, source, ...rest);
        };
        const mediaDevices = {
          getDisplayMedia: async () => {
            const screen = Object.assign(document.createElement('canvas'), { width: 640, height: 200 }), context = screen.getContext('2d');
            const paint = () => { context.fillStyle = 'white'; context.fillRect(0, 0, 640, 200); context.fillStyle = 'black'; context.font = '64px sans-serif'; context.fillText('Shared screen', 60, 120); };
            paint();
            window.painter = setInterval(paint, 100);
            return window.shared = screen.captureStream(10);
          },
        };
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices });
      });
      await page.click('[data-action="screen-ocr"]');
      await shows(page, 0, /Shared screen/);
      assert.deepEqual(await page.evaluate(() => [window.drawn, document.querySelectorAll('video').length, window.shared.getTracks().map((track) => track.readyState)]), [[true], 0, ['ended']]);
    },
  },
  {
    tool: 'browse',
    name: 'an element that the Tab key reached is not left under the top bar, also where the browser does not scroll',
    async run({ open }) {
      const { page, origin } = await open({ context: { viewport: { width: 1280, height: 800 } } });
      await page.goto(origin + '/#/browse');
      const link = page.locator('.tool-card a').nth(40);
      await link.waitFor();
      // Puts the link half under the bar, as Firefox leaves it, and gives it the focus in the same way.
      const covered = () => link.evaluate((node) => Math.round(document.querySelector('.topbar').getBoundingClientRect().bottom - node.getBoundingClientRect().top));
      const reach = (act) => link.evaluate((node, act) => {
        document.activeElement.blur();
        const bar = document.querySelector('.topbar').getBoundingClientRect(), box = node.getBoundingClientRect();
        window.scrollBy({ top: box.top + box.height / 2 - bar.bottom, behavior: 'instant' });
        document.body.dispatchEvent(act === 'Tab' ? new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }) : new PointerEvent('pointerdown', { bubbles: true }));
        node.focus({ preventScroll: true });
      }, act);
      await reach('Tab');
      await until(covered, (pixels) => pixels <= 0, 'the link stays under the top bar');
      await reach('click');
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.ok(await covered() > 0, 'the page moves after a click');
      // Buttons of the bar itself move nothing.
      const before = await page.evaluate(() => scrollY);
      await page.evaluate(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); document.querySelector('.topbar button').focus({ preventScroll: true }); return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
      assert.equal(await page.evaluate(() => scrollY), before);
    },
  },
  {
    tool: 'color-tools',
    name: 'typing or picking in a field that belongs to a choice sets the choice',
    async run({ open }) {
      const { page, openTool } = await open();
      const chosen = (name) => field(page, name).inputValue();
      const typed = async (name, text) => { await field(page, name).fill(''); await field(page, name).pressSequentially(text); };
      await openTool('color-tools');
      await field(page, 'picker').fill('#ff0000');
      await shows(page, 0, /#ff0000/);
      assert.equal(await chosen('source'), 'Picker');
      assert.doesNotMatch(await resultOf(page, 0), /This is the color of/);
      await typed('value', 'teal');
      await shows(page, 0, /#008080/);
      assert.equal(await chosen('source'), 'CSS color field');
      await field(page, 'picker').fill('#00ff00');
      await shows(page, 0, /#00ff00/);
      // A choice by hand stays until something is entered again, and so does one from an earlier visit.
      await field(page, 'source').selectOption('CSS color field');
      await shows(page, 0, /#008080/);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:draft:color-tools') || '{}').source === 'CSS color field');
      await page.reload();
      await shows(page, 0, /#008080/);
      assert.deepEqual([await chosen('source'), await chosen('picker')], ['CSS color field', '#00ff00']);

      await openTool('blurhash');
      assert.equal(await chosen('mode'), 'Encode image');
      await field(page, 'width').fill('64');
      assert.equal(await chosen('mode'), 'Encode image');
      await typed('hash', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj');
      assert.equal(await chosen('mode'), 'Decode BlurHash');
      await field(page, 'mode').selectOption('Encode image');
      await field(page, 'hash').fill('');
      assert.equal(await chosen('mode'), 'Encode image', 'emptying a field asks for nothing');

      await openTool('base64-file-converter');
      await field(page, 'files').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
      assert.equal(await chosen('mode'), 'File to Base64');
      await run(page);
      await shows(page, 0, /aGVsbG8=/);
      await typed('input', 'aGk=');
      assert.equal(await chosen('mode'), 'Base64 to File');
      await run(page);
      await shows(page, 0, /2 bytes decoded/);
    },
  },
  {
    tool: 'color-tools',
    name: 'a preset brings back its own choice, whatever stands in the other fields',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('color-tools');
      await page.evaluate(() => { window.prompt = () => 'By hand'; });
      await field(page, 'value').fill('teal');
      await field(page, 'picker').fill('#ff0000');
      await field(page, 'source').selectOption('CSS color field');
      await page.click('[data-action="save-preset"]');
      await field(page, 'picker').fill('#00ff00');
      await shows(page, 0, /#00ff00/);
      await page.locator('#preset-select').selectOption('By hand');
      await shows(page, 0, /#008080/);
      assert.deepEqual([await field(page, 'source').inputValue(), await field(page, 'picker').inputValue()], ['CSS color field', '#ff0000']);
    },
  },
  {
    tool: 'extract-hex-colors',
    name: 'colors in lists, tables, code and beside an emoji are listed',
    async run({ open }) {
      const { runTool } = await open();
      for (const [input, colors] of [
        ['#ec3d25/#297cfc/#ffffff', '#ec3d25 #297cfc #ffffff'], ['Site,Color\nhttps://a.org,#ff0000\nhttps://b.org,#00ff00', '#ff0000 #00ff00'],
        ['❤️#ff0000 1️⃣#abc', '#ff0000 #abc'], ['"#fff\\n#000\\t#111"', '#fff #000 #111'], ['{"u":"https:\\/\\/a.org\\/p\\/-#abc"} #def', '#def'],
      ]) assert.equal((await runTool('extract-hex-colors', { input })).text.split('\n').join(' '), colors, input);
    },
  },
  {
    tool: 'msgpack-viewer',
    name: 'bytes in a list or in program code are read, also those of one digit',
    async run({ open }) {
      const { runTool } = await open();
      for (const input of ['0x92 0xD 0xA', '{0x92, 0xD, 0xA};', '"\\x92\\x0D\\x0A"', '920d0a']) assert.deepEqual(JSON.parse((await runTool('msgpack-viewer', { input })).text), [13, 10], input);
      assert.match((await runTool('msgpack-viewer', { input: '920d0' })).error, /Enter complete hexadecimal bytes/);
      const encrypted = (await runTool('xor-cipher', { input: 'Hi', key: 'a' })).text;
      assert.equal((await runTool('xor-cipher', { input: encrypted.replace(/../g, (byte) => `0x${byte}, `), mode: 'Decrypt', key: '0x61', hexKey: true })).text, 'Hi');
      assert.equal((await runTool('rc4-cipher', { input: '\\x01\\x02', mode: 'Decrypt', key: '0xD 0xA', hexKey: true })).text, (await runTool('rc4-cipher', { input: '0102', mode: 'Decrypt', key: '0d0a', hexKey: true })).text);
    },
  },
  {
    tool: 'csv-chart',
    name: 'the saved chart shows the same as the chart on the page, also with long names',
    async run({ open }) {
      const { page, runTool } = await open();
      const names = ['Northern region', 'Southern region', 'Eastern region'];
      for (const mode of ['Bar', 'Line', 'Pie']) {
        await runTool('csv-chart', { input: 'name,value\n' + names.map((name, i) => `${name},${i + 1}`).join('\n'), column: 'value', label: 'name', mode });
        const different = await page.evaluate(async () => {
          const shown = document.querySelector('#result canvas.chart'), saved = await createImageBitmap(await (await fetch(document.querySelector('#result a[download="chart.png"]').href)).blob());
          const draw = (picture) => {
            const canvas = Object.assign(document.createElement('canvas'), { width: shown.width, height: shown.height }), context = canvas.getContext('2d', { willReadFrequently: true });
            context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(picture, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height).data;
          };
          const [first, second] = [draw(shown), draw(saved)];
          return first.reduce((sum, value, i) => sum + (Math.abs(value - second[i]) > 24), 0);
        });
        assert.equal(different, 0, `${mode}: ${different} values differ`);
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'a shared screen without text gives a note and no text',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('word-counter');
      await page.evaluate(() => {
        const getDisplayMedia = async () => {
          const screen = Object.assign(document.createElement('canvas'), { width: 640, height: 200 }), context = screen.getContext('2d');
          const paint = () => { context.fillStyle = 'white'; context.fillRect(0, 0, 640, 200); };
          paint();
          setInterval(paint, 100);
          return screen.captureStream(10);
        };
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
      });
      await page.click('[data-action="screen-ocr"]');
      await shows(page, 0, /No text was recognized/);
      assert.equal(await page.locator('#result .text-output').innerText(), '');
    },
  },
  {
    tool: 'case-converter',
    name: 'a chain or recipe that is saved twice gets a name of its own, and the page says so',
    async run({ open }) {
      const { page, openTool, origin } = await open();
      const titles = async (count) => (await until(() => stored(page, 'preferences'), (prefs) => prefs?.recipes?.length === count, `there are not ${count} recipes`)).recipes.map(({ title }) => title);
      await openTool('lowercase?chain=case-converter');
      const save = page.locator('[data-action="save-chain-recipe"]').first();
      await save.click();
      await says(page, /Saved as recipe "lowercase → Case Converter"\. Rename/);
      const [name] = await titles(1);
      await save.click();
      await says(page, /Another recipe has the name "lowercase → Case Converter", so this one is saved as "lowercase → Case Converter \(2\)"\. Rename/);
      assert.deepEqual(await titles(2), [name, `${name} (2)`]);

      await page.goto(`${origin}/#/`);
      for (const [index, message] of [/Recipe "Weekly" saved\./, /Another recipe has the name "weekly", so this one is saved as "weekly \(2\)"\./].entries()) {
        await page.fill('[data-recipe-name]', index ? 'weekly' : 'Weekly');
        for (const step of ['step1', 'step2']) await page.selectOption(`[data-recipe-${step}]`, { index: 2 });
        await page.click('[data-action="save-recipe"]');
        await says(page, message);
      }
      assert.deepEqual((await titles(4)).slice(2), ['Weekly', 'weekly (2)']);
      await page.click('[data-action="save-recipe"]');
      await says(page, /Name the recipe and pick two tools/);
      await titles(4);
    },
  },
  {
    tool: 'math-evaluator',
    name: 'percentages have a line each, typed digits stay, and messages name the line',
    async run({ open }) {
      const { runTool } = await open();
      for (const tool of ['math-evaluator', 'scientific-calculator', 'scientific-calculator-pro']) {
        assert.deepEqual((await runTool(tool, { input: '5%\n10%' })).table, [['5%', '0.05'], ['10%', '0.1']], tool);
        assert.match((await runTool(tool, { input: '2+2\n1/0\n3' })).error || '', /Line 2, character 1: This expression has no result/, tool);
        assert.match((await runTool(tool, { input: 'map(1,2)' })).error || '', /map\(\) needs the name of a function first/, tool);
      }
      assert.match((await runTool('math-evaluator', { input: '0.1234567890123' })).text, /= 0\.1234567890123$/);
      assert.match((await runTool('math-evaluator', { input: '50% + 50%' })).text, /= 1$/);
    },
  },
  {
    tool: 'confusables-checker',
    name: 'circled letters, ligatures and the Kelvin sign in an address are listed',
    async run({ open }) {
      const { runTool } = await open();
      for (const [input, count, plain] of [['ⓟⓐⓨpal.com', 3, 'paypal.com'], ['ﬁnance.com', 1, 'finance.com'], ['faceboo\u212a.com', 1, 'facebooK.com'], ['Take Ⓜ️ to 5 ㎏ ™', 0, '']]) {
        const { table, text } = await runTool('confusables-checker', { input });
        assert.equal(table?.length ?? 0, count, input);
        assert.ok(text.endsWith(plain), text);
      }
    },
  },
  {
    tool: 'tailwind-sorter',
    name: 'classes that work together are no conflict, and classes for all axes come first',
    async run({ open }) {
      const { runTool } = await open();
      for (const input of ['mask-[url(/a.png)] mask-no-repeat mask-center mask-cover', 'mask-t-from-50% mask-b-from-50%', 'drop-shadow-md drop-shadow-red-500', 'text-shadow-sm text-shadow-red-500', 'contain-size contain-layout'])
        assert.equal((await runTool('tailwind-sorter', { input })).table?.length ?? 0, 0, input);
      for (const input of ['mask-center mask-top', 'drop-shadow-md drop-shadow-lg']) assert.equal((await runTool('tailwind-sorter', { input })).table?.length, 1, input);
      const { text } = await runTool('tailwind-sorter', { input: 'p-2 scale-x-75 scale-50 group backface-hidden' });
      assert.equal(text.trim(), 'group scale-50 scale-x-75 p-2 backface-hidden');
    },
  },
  {
    tool: 'word-counter',
    name: 'a table with lines on the shared screen is read',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('word-counter');
      const rows = [['Name', 'City', 'Amount'], ['Anna', 'Berlin', '1250'], ['Peter', 'London', '3480'], ['Maria', 'Madrid', '7615'], ['Oliver', 'Vienna', '9024']];
      await page.evaluate((rows) => {
        const getDisplayMedia = async () => {
          const screen = Object.assign(document.createElement('canvas'), { width: 1000, height: 700 }), context = screen.getContext('2d');
          const paint = () => {
            context.fillStyle = 'white'; context.fillRect(0, 0, 1000, 700);
            context.fillStyle = context.strokeStyle = 'black'; context.font = '28px sans-serif'; context.lineWidth = 2;
            rows.forEach((row, y) => row.forEach((text, x) => { context.strokeRect(50 + x * 300, 50 + y * 120, 300, 120); context.fillText(text, 80 + x * 300, 122 + y * 120); }));
          };
          paint();
          setInterval(paint, 100);
          return screen.captureStream(10);
        };
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
      }, rows);
      await page.click('[data-action="screen-ocr"]');
      await until(() => resultOf(page, 0), (text) => rows.flat().every((word) => text.includes(word)) || /No text was recognized/.test(text), 'the screen was not read');
      const text = await resultOf(page, 0);
      assert.deepEqual(rows.flat().filter((word) => !text.includes(word)), []);
    },
  },
  {
    tool: 'extract-hex-colors',
    name: 'colors behind a line height or another color are listed',
    async run({ open }) {
      const { runTool } = await open();
      for (const [input, colors] of [['a{font:12px/1.5#333;color:#000}', '#333 #000'], ['#fff#000', '#fff #000'], ['#111/#222/#333/#444 page.html#add docs/a.b/#add', '#111 #222 #333 #444']])
        assert.equal((await runTool('extract-hex-colors', { input })).text.split('\n').join(' '), colors, input);
    },
  },
  {
    tool: 'confusables-checker',
    name: 'two slash look-alikes in a row are both listed',
    async run({ open }) {
      const { runTool } = await open();
      for (const [input, plain] of [['https:\u2044\u2044paypal.com', 'https://paypal.com'], ['a.com\u2044\u2044b', 'a.com//b']]) {
        const { table, text } = await runTool('confusables-checker', { input });
        assert.equal(table?.length, 2, input);
        assert.ok(text.endsWith(plain), text);
      }
    },
  },
  {
    tool: 'common-ports-reference',
    name: 'names with a hyphen find the port',
    async run({ open }) {
      const { runTool } = await open();
      for (const [query, port] of [['pi-hole', '53'], ['e-mail', '25'], ['home-assistant', '8123']]) assert.equal((await runTool('common-ports-reference', { query })).table?.[0]?.[0], port, query);
    },
  },
  {
    tool: 'pii-scanner',
    name: 'numbers behind compound words for a phone or fax are hidden here and in Text Redactor',
    async run({ open }) {
      const { runTool } = await open(), input = ['Faxnummer: 555-0147', 'Telnr. 9876543210', '{"mobileNumber": "555-0199"}', 'Mobilfunk: 9876543211', '', 'name;Faxnummern', 'Ada;555-0148'].join('\n');
      for (const [tool, values] of [['pii-scanner', { input, redact: true }], ['text-redactor', { input }]]) assert.doesNotMatch((await runTool(tool, values)).text, /555-01|98765/, tool);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'English lines with Arabic or Hebrew words keep their order, and phone numbers begin with their first digits',
    async run({ open }) {
      const { runTool } = await open(), { text } = await runTool('pdf-to-text', { files: { name: 'mixed.pdf', mimeType: 'application/pdf', buffer: mixedText() } });
      assert.deepEqual(text.trim().split('\n'), mixedLines);
    },
  },
  {
    tool: 'wifi-qr',
    name: 'the sample of the Wi-Fi QR code has a password, and leaves one that was typed',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('wifi-qr');
      await page.click('[data-action="sample-tool"]');
      await run(page);
      await until(() => page.locator('#result a.download-link').count(), (count) => count === 2, 'the sample gives no code');
      await openTool('wifi-qr');
      await field(page, 'pass').fill('my own');
      await page.click('[data-action="sample-tool"]');
      assert.deepEqual([await field(page, 'ssid').inputValue(), await field(page, 'pass').inputValue()], ['Home network', 'my own']);
    },
  },
  {
    tool: 'timestamp-converter',
    name: 'header lines are read, 26-01-05 has a note, ranges of holidays are refused, and an empty key is named',
    async run({ open }) {
      const { runTool } = await open();
      const header = await runTool('timestamp-converter', { value: 'Date: Mon, 05 Jan 2026 10:00:00 +0200' });
      assert.equal(header.stats['ISO 8601'], '2026-01-05T08:00:00.000Z');
      assert.equal((await runTool('iso-8601-formatter', { value: '26-01-05' })).note, 'Read as 26 January 2005, with the day first. For 5 January 2026, write 2026-01-05.');
      for (const words of ['up to and including', 'tot en met', 'do', '>']) assert.match((await runTool('working-days', { start: '2026-12-21', end: '2027-01-03', holidays: `2026-12-24 ${words} 2026-12-28` })).error, /write each day of a range/, words);
      assert.match((await runTool('json-validator', { input: '{"a":{"":1,"":2}}' })).note, /in the same object: a\."" *\. /);
    },
  },
  {
    tool: 'case-converter',
    name: 'Back brings the first of two equal tools back to its place, with what was set there',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase?chain=case-converter,case-converter,word-counter');
      await field(page, 'style', 1).selectOption('snake-case');
      await field(page, 'style', 2).selectOption('kebab-case');
      await field(page, 'input').fill('One Two');
      await run(page);
      await shows(page, 2, /one-two/);
      // All at once, because a tool can go at any moment.
      const styles = () => page.evaluate(() => [...document.querySelectorAll('#tool-form [name="style"]')].map(({ value }) => value).join(' '));
      const styled = (wanted) => until(styles, (now) => now === wanted, `the tools are not set to ${wanted}`);
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await styled('kebab-case');
      await page.goBack();
      await styled('snake-case kebab-case');
      await shows(page, 1, /^one_two$/);
      await shows(page, 2, /^one-two$/);
      // Forward closes the same one again, and the second one can go as well.
      await page.goForward();
      await styled('kebab-case');
      await page.goBack();
      await styled('snake-case kebab-case');
      await pane(page, 2).locator('[data-action="split-close"]').click();
      await styled('snake-case');
      await page.goBack();
      await styled('snake-case kebab-case');
      // Reset gives the tool its own values, not those from before.
      await pane(page, 2).locator('[data-action="reset-tool"]').click();
      await styled('snake-case camel-case');
      // After loading the page again, the entries of the history still name the same tools.
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await styled('camel-case');
      await page.reload();
      await field(page, 'style', 1).selectOption('kebab-case');
      await page.goBack();
      await until(styles, (now) => / kebab-case$/.test(now), 'the tool that stays has lost its place');
    },
  },
  {
    tool: 'case-converter',
    name: 'the draft holds what stands in the equal tool that stays, and not what a closed one had',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase?chain=case-converter,case-converter');
      await field(page, 'style', 1).selectOption('snake-case');
      await field(page, 'style', 2).selectOption('kebab-case');
      await field(page, 'input').fill('One Two');
      await run(page);
      await shows(page, 2, /one-two/);
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await until(() => names(page), (now) => now.length === 2, 'no tool is closed');
      const draft = await until(() => stored(page, 'draft:case-converter'), (values) => values?.style === 'kebab-case', 'the draft is not that of the tool that stays');
      assert.ok(!draft.input, 'text that nobody typed is in the draft');
      // Also not after a change in that tool, or when the change was made right before the other tool was closed.
      await field(page, 'style', 1).selectOption('camel-case');
      const changed = await until(() => stored(page, 'draft:case-converter'), (values) => values?.style === 'camel-case', 'the change is not in the draft');
      assert.ok(!changed.input, 'text that nobody typed is in the draft after a change');
      await field(page, 'style', 1).selectOption('kebab-case');
      await until(() => stored(page, 'draft:case-converter'), (values) => values?.style === 'kebab-case', 'the change is not in the draft');
      await page.reload();
      await until(() => field(page, 'style', 1).inputValue(), (style) => style === 'kebab-case', 'the tool has the settings of the closed one');
      await shows(page, 1, /^one-two$/);
      // The one that comes back owns the draft again.
      await page.goBack();
      await until(() => names(page), (now) => now.length === 3, 'the tool is not back');
      await field(page, 'style', 1).selectOption('snake-case');
      await until(() => stored(page, 'draft:case-converter'), (values) => values?.style === 'snake-case', 'the draft is not that of the first tool');
    },
  },
  {
    tool: 'trim-whitespace',
    name: 'only text from the right has the style for its direction, and long lines do not',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('trim-whitespace');
      const style = (name = 'input') => field(page, name).evaluate((node) => getComputedStyle(node).unicodeBidi);
      const put = (text) => field(page, 'input').evaluate((node, text) => { node.value = text; node.dispatchEvent(new InputEvent('input', { bubbles: true })); }, text);
      const latin = await style(), hebrew = '\u05e9\u05dc\u05d5\u05dd';
      assert.notEqual(latin, 'plaintext');
      for (const [text, wanted] of [['one', latin], [`a\n${hebrew}`, 'plaintext'], ['x'.repeat(300000), latin], [`${hebrew} ${'x'.repeat(100000)}`, latin], ['\u0645\u0631\u062d\u0628\u0627', 'plaintext']]) {
        await put(text);
        assert.equal(await style(), wanted, text.slice(0, 20));
      }
      // The draft fills the field after loading the page again.
      await until(() => stored(page, 'draft:trim-whitespace'), (values) => values?.input?.startsWith('\u0645'), 'no draft is stored');
      await page.reload();
      await until(style, (now) => now === 'plaintext', 'the text of the draft does not run from the right');
      // Text of an opened file, and text from the tool in front
      await openTool('case-converter');
      await field(page, 'input').fill('one');
      assert.equal(await style(), latin);
      await openTool('lowercase?chain=trim-whitespace');
      await field(page, 'input').fill(hebrew);
      await run(page);
      await until(() => field(page, 'input', 1).evaluate((node) => getComputedStyle(node).unicodeBidi), (now) => now === 'plaintext', 'text that was passed on does not run from the right');
      await openTool('csv-to-json');
      await field(page, 'files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(`${hebrew},b\n1,2\n`) });
      await until(style, (now) => now === 'plaintext', 'the text of a file does not run from the right');
    },
  },
  {
    tool: 'json-formatter',
    name: 'the note that the tool before has no result stays when an entry of the run history is pressed',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('json-formatter?chain=json-to-xml');
      const chips = pane(page, 1).locator('[data-run-history]'), none = 'JSON Formatter has no result for its current input. This result is for earlier input.';
      for (const number of [1, 2]) {
        await field(page, 'input').fill(`{"a":${number}}`);
        await run(page);
        await until(() => field(page, 'input', 1).inputValue(), (text) => text.includes(number), 'the result is not passed on');
        await run(page, 1);
        await shows(page, 1, new RegExp(`<a>${number}</a>`));
      }
      await field(page, 'input').fill('{"a":');
      await run(page);
      await notes(page, 1, none);
      await chips.first().click();
      await notes(page, 1, none);
      // An older one belongs to other input here too, and the newest one again only to that of the tool before.
      await chips.last().click();
      await shows(page, 1, /<a>1<\/a>/);
      await notes(page, 1, 'This result is for earlier input.');
      await chips.first().click();
      await shows(page, 1, /<a>2<\/a>/);
      await notes(page, 1, none);
      // With a result in the tool before, the note goes for good.
      await field(page, 'input').fill('{"a":2}');
      await run(page);
      await run(page, 1);
      await notes(page, 1, '');
      await chips.first().click();
      await notes(page, 1, '');
    },
  },
  {
    tool: 'csv-to-json',
    name: 'every tool of a chain keeps its earlier runs when one was closed',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('csv-to-json?chain=json-formatter,json-to-xml');
      for (let number = 1; number <= 8; number++) {
        await field(page, 'input').fill(`name\nv${number}`);
        for (const index of [0, 1, 2]) {
          if (index) await until(() => field(page, 'input', index).inputValue(), (text) => text.includes(`v${number}`), `pane ${index} gets no text`);
          await run(page, index);
          await shows(page, index, new RegExp(`v${number}`));
        }
      }
      const chips = (index) => pane(page, index).locator('[data-run-history]');
      await pane(page, 1).locator('[data-action="split-close"]').click();
      await until(() => names(page), (now) => now.length === 2, 'the tool is not closed');
      await field(page, 'input').fill('name\nnew');
      await run(page);
      await shows(page, 0, /new/);
      assert.deepEqual([await chips(0).count(), await chips(1).count()], [8, 8]);
      for (const at of [5, 6, 7]) {
        await chips(1).nth(at).click();
        await shows(page, 1, new RegExp(`v${8 - at}`));
      }
    },
  },
  {
    tool: 'csv-chart',
    name: 'long names with a number are cut under a chart instead of left out',
    async run({ open }) {
      const { page, openTool } = await open({ init: () => {
        window.written = [];
        const { fillText } = CanvasRenderingContext2D.prototype;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.written.push(text); return fillText.call(this, text, ...rest); };
      } });
      const products = ['Laptop 13 inch silver', 'Laptop 15 inch silver', 'Laptop 17 inch black', 'Tablet 10 inch black', 'Phone 6 inch blue case'];
      await openTool('csv-chart');
      await field(page, 'input').fill(`name,sold\n${products.map((name, i) => `${name},${i + 3}`).join('\n')}`);
      await run(page);
      await until(() => pane(page, 0).locator('#result canvas').count(), Boolean, 'there is no chart');
      const written = await page.evaluate(() => window.written);
      for (const name of products) assert.ok(written.some((text) => text === name || text.endsWith('…') && text.length > 8 && name.startsWith(text.slice(0, -1))), `${name} is missing in ${written}`);
    },
  },
  {
    tool: 'number-base-converter',
    name: 'a field of one line takes the first line of a dropped file, and the page says so',
    async run({ open }) {
      const { page, origin } = await open({ plainHttp: true, init: () => { if (location.protocol !== 'about:') localStorage.setItem('localkit:preferences', '{"dropRules":[{"ext":"txt","tool":"number-base-converter"},{"ext":"list","tool":"ip-converter"}]}'); } });
      const home = async () => { await page.goto('about:blank'); await page.goto(origin + '/#/'); await page.locator('#universal-drop').waitFor(); };
      for (const [name, text, id, first, answer, lines] of [['n.txt', '\n12\n34\n', 'number-base-converter', '12', /\b0?xc\b|\bC\b/i, 2], ['hosts.list', '192.168.1.0\r\n192.168.1.1\r\n192.168.1.2', 'ip-converter', '192.168.1.0', null, 3]]) {
        await home();
        await give(page, 'drop', [{ name, type: '', text }]);
        await until(() => route(page), (hash) => hash === `#/tool/${id}`, `${name} does not open ${id}`);
        await until(() => field(page, 'input').inputValue(), (value) => value === first, `the lines of ${name} are joined`);
        await says(page, new RegExp(`takes one line and uses the first of the ${lines} lines\\.$`));
        if (answer) await shows(page, 0, answer);
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'a refused file leaves the result for the text of an earlier visit',
    async run({ open }) {
      const { page, openTool } = await open({ init: () => { if (location.protocol !== 'about:') localStorage.setItem('localkit:preferences', '{"dropRules":[{"ext":"dat","tool":"word-counter"}]}'); } });
      await openTool('word-counter');
      await field(page, 'input').fill('alpha beta');
      await until(() => stored(page, 'draft:word-counter'), (draft) => draft?.input === 'alpha beta', 'the draft is not stored');
      await page.goto(new URL('/#/', page.url()).href);
      await page.locator('#universal-drop').waitFor();
      await give(page, 'drop', [{ name: 'x.dat', type: '', text: '\0'.repeat(200) }]);
      await says(page, /Word Counter works on text, and x\.dat is not a text file\./);
      assert.equal(await field(page, 'input').inputValue(), 'alpha beta');
      await shows(page, 0, /Words\s+2/);
    },
  },
  {
    tool: 'cbz-creator',
    name: 'Remove in the line of a folder leaves the files that are not from it',
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('cbz-creator');
      await page.locator('.file-select').first().evaluate((box) => {
        const file = (name) => ({ isFile: true, isDirectory: false, name, fullPath: '/' + name, file: (done) => done(new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13)], name, { type: 'image/png' })) });
        const folder = { isFile: false, isDirectory: true, name: 'comic', fullPath: '/comic', createReader: () => ({ given: false, readEntries(done) { const list = this.given ? [] : [file('1.png'), file('2.png')]; this.given = true; done(list); } }) };
        const entries = [folder, file('loose.png')], data = new DataTransfer();
        for (const { name } of entries) data.items.add(new File(['x'], name));
        let at = 0;
        DataTransferItem.prototype.webkitGetAsEntry = () => entries[at++ % entries.length];
        box.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
      });
      const list = () => page.locator('[data-selected="files"] > div > span').allInnerTexts();
      await until(list, (rows) => rows.length === 4, 'the files are not listed');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-add-files]').click()]);
      await chooser.setFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('y') });
      await until(list, (rows) => rows.length === 5, 'the file is not added');
      await page.getByRole('button', { name: 'Remove comic', exact: true }).click();
      assert.deepEqual((await list()).sort(), ['cover.png', 'loose.png']);
      assert.equal(await page.locator('[data-remove-file="all"]').count(), 0);
    },
  },
  {
    tool: 'video-trim',
    name: 'a recording with the type of a text goes to the open video tool when it is pasted, also one that was cut anywhere',
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true }), type = 'text/vnd.trolltech.linguist';
      for (const [name, bytes] of [['clip.ts', stream(20)], ['cut.ts', stream(20, 100)]]) {
        await openTool('video-trim');
        await give(page, 'paste', [{ name, type, base64: bytes.toString('base64') }]);
        await says(page, /^Added to /);
        assert.equal(await route(page), '#/tool/video-trim');
        assert.match(await pane(page, 0).locator('[data-selected]').first().innerText(), new RegExp(name.replace('.', '\\.')));
      }
      // A text with the same ending is none, and goes to its own tool.
      await openTool('video-trim');
      await give(page, 'paste', [{ name: 'app.ts', type, text: 'export const answer: number = 42;\n' }]);
      await until(() => route(page), (hash) => hash === '#/tool/eol-fixer', 'the text stays in the video tool');
    },
  },
  {
    tool: 'workspace',
    name: 'Back returns to the same place of a list after a filter, a reload in the tool and a click on the link of the open page',
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('word-counter');
      const top = () => page.evaluate(() => Math.round(scrollY)), at = (wanted) => until(top, (now) => Math.abs(now - wanted) < 3, `the page is not at ${wanted}`);
      const list = async () => { await page.evaluate(() => { location.hash = '#/browse'; }); await page.locator('#catalog-filter').waitFor(); };
      const scroll = async (wanted) => { await page.evaluate((wanted) => scrollTo(0, wanted), wanted); await at(wanted); };
      // The card in the middle of the window, which Back has to show again
      const middle = () => page.evaluate(() => [...document.querySelectorAll('#catalog-items .card-link')].find((card) => card.getBoundingClientRect().bottom > innerHeight / 2)?.getAttribute('href'));
      const leave = async () => { const href = await middle(); await page.locator(`#catalog-items a[href="${href}"]`).first().click(); await until(() => route(page), (hash) => hash === href, 'the tool does not open'); return href; };
      const back = async () => { await page.goBack(); await page.locator('#catalog-filter').waitFor(); };

      await list();
      await page.locator('.sidebar a[href="#/browse"]').first().click();
      await scroll(1800);
      let href = await leave();
      await back();
      await at(1800);
      assert.equal(await middle(), href);

      const filter = page.locator('#catalog-filter'), count = () => page.locator('#filter-count').innerText();
      await filter.fill('image');
      await until(count, (text) => !text.startsWith('9'), 'the list is not filtered');
      await page.waitForFunction(() => performance.getEntriesByType('resource').some(({ name, responseEnd }) => name.includes('search-words') && responseEnd));
      const many = await count();
      await scroll(900);
      href = await leave();
      await back();
      assert.equal(await filter.inputValue(), 'image');
      await at(900);
      await until(count, (text) => text === many, 'another number of tools is listed');
      assert.equal(await middle(), href);

      href = await leave();
      await page.reload();
      await pane(page, 0).waitFor();
      await back();
      await at(900);
      await until(count, (text) => text === many, 'another number of tools is listed after a reload');
      assert.equal(await middle(), href);
      // An emptied filter stays empty.
      await filter.fill('');
      await scroll(1200);
      await leave();
      await back();
      await at(1200);
      assert.equal(await filter.inputValue(), '');
      // A page that is opened anew begins at its top, without the filter.
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.locator('[data-preference="theme"]').waitFor();
      await list();
      await at(0);
    },
  },
  {
    tool: 'workspace',
    name: 'Back returns to the same place of Settings, Server status and Home, also when a part above it is filled in later',
    async run({ open, origin }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('word-counter');
      let late = 0;
      await page.route('**/api/**', async (route) => { await new Promise((done) => setTimeout(done, late)); await route.fallback(); });
      const go = async (hash) => { await page.evaluate((hash) => { location.hash = hash; }, hash); await until(() => page.evaluate(() => document.title), (title) => /Word Counter/.test(title) === /word-counter/.test(hash), 'the page does not change'); };
      // The page is ready when its height has been the same for a while.
      const calm = () => page.evaluate(async () => {
        for (let same = 0, last = 0, end = performance.now() + 30000; same < 15 && performance.now() < end;) { await new Promise((done) => setTimeout(done, 60)); const now = document.querySelector('#app').offsetHeight; same = now === last ? same + 1 : 0; last = now; }
      });
      // The text in the upper half of the window, and where it stands
      const seen = () => page.evaluate(() => {
        const at = [...document.querySelectorAll('#main :is(h1, h2, h3, label, p)')].find((node) => node.getBoundingClientRect().height && node.getBoundingClientRect().top > 120);
        return [Math.round(scrollY), at.textContent.trim().slice(0, 40), Math.round(at.getBoundingClientRect().top)];
      });
      // Nobody leaves the page before it is drawn at the new place. WebKit reports the scrolling only then.
      const scroll = (top) => page.evaluate((top) => new Promise((done) => { scrollTo(0, top); requestAnimationFrame(() => requestAnimationFrame(done)); }), top);
      for (const [hash, tops] of [['#/settings', [600, 1500]], ['#/', [600]], ['#/admin', [60]]]) for (const top of tops) {
        late = 0;
        await go(hash);
        await calm();
        await scroll(top);
        await until(() => page.evaluate(() => scrollY), (now) => now > 0, 'the page does not scroll');
        const before = await seen();
        for (const reload of [false, true, true]) {
          await go('#/tool/word-counter');
          if (reload) { await page.reload(); await pane(page, 0).waitFor(); }
          late = 700;
          await page.goBack();
          await until(() => route(page), (now) => now === hash, 'Back does not leave the tool');
          await page.waitForTimeout(900);
          await calm();
          assert.deepEqual(await seen(), before, `${hash} at ${top}${reload ? ', reloaded in the tool' : ''}`);
        }
      }
      // Whoever scrolls before the answer comes stays where they are.
      late = 0;
      await go('#/settings');
      await calm();
      await scroll(1500);
      await until(() => page.evaluate(() => scrollY), (now) => now === 1500, 'the page does not scroll');
      await go('#/tool/word-counter');
      await page.reload();
      await pane(page, 0).waitFor();
      late = 2500;
      await page.goBack();
      await until(() => page.evaluate(() => scrollY), (now) => now === 1500, 'the page is not at its place');
      await page.mouse.move(700, 400);
      await page.mouse.wheel(0, 700);
      await until(() => page.evaluate(() => scrollY), (now) => now === 2200, 'the wheel does not scroll'); // WebKit gets there in several steps.
      const text = (await seen())[1];
      await page.waitForTimeout(2600);
      await calm();
      assert.equal((await seen())[1], text);
      assert.ok(await page.evaluate(() => scrollY) > 2100);
    },
  },
  {
    tool: 'workspace',
    name: 'without JavaScript the page says only that it needs it',
    async run({ open }) {
      const { page, origin } = await open({ context: { javaScriptEnabled: false } });
      await page.goto(origin);
      await page.locator('.first-load').last().waitFor();
      assert.deepEqual(await page.locator('.first-load:visible').allTextContents(), ['LocalKit needs JavaScript, because all tools run in this browser.']);
    },
  },
  {
    tool: 'settings',
    name: 'buttons and links in the lists of the home page, Recent files and the folder rules say what they belong to',
    async run({ open }) {
      const recipes = ['First', 'Second'].map((title) => ({ id: `custom-${title}`, title, text: title, steps: [{ id: 'json-formatter', values: {}, kind: 'auto' }, { id: 'word-counter', values: {}, kind: 'auto' }] }));
      const recent = [['one.txt', true], ['two & "three".txt', true], ['four.txt'], ['five.txt']].map(([name, saved], at) => ({ id: `r${at}`, name, size: 3, time: 1, tool: 'word-counter', saved }));
      const preferences = { collections: { Work: ['word-counter'], 'Home <b>': ['json-formatter'] }, recipes, watchRules: [{ ext: 'log', action: 'drop' }, { ext: '', action: 'drop' }, { ext: '', action: 'drop' }] };
      const { page, origin } = await open({ init: `if (!localStorage.getItem('localkit:recent')) for (const [key, value] of Object.entries(${JSON.stringify({ preferences, recent })})) localStorage.setItem('localkit:' + key, JSON.stringify(value));` });
      const named = async (hash) => {
        await page.goto('about:blank');
        await page.goto(`${origin}/${hash}`);
        await page.locator('#main h1').waitFor();
        // A tool that stands in two sections has the same name in both.
        const lines = (await page.locator('#main').ariaSnapshot()).split('\n').map((line) => line.trim().match(/^- '?((?:button|link) "(?:\\.|[^"\\])*")/)?.[1]).filter((line) => line && !/favorite|^link "(?:JSON Formatter|Word Counter)/.test(line));
        assert.deepEqual(lines.filter((line, at) => lines.indexOf(line) !== at), [], hash);
        return lines;
      };
      const button = (name) => page.getByRole('button', { name, exact: true });
      const home = await named('#/');
      for (const name of ['button "Delete First"', 'button "Delete Work"', 'link "View all in Work"', 'button "Reopen one.txt"', 'button "Open tool for four.txt"']) assert.ok(home.includes(name), `${name} in ${home.filter((line) => /elete|iew all|open|Open/.test(line)).join()}`);
      assert.equal(await button('Reopen two & "three".txt').count(), 1);
      await named('#/recent');
      await named('#/settings');
      assert.deepEqual(await page.locator('.watch-rule-row').evaluateAll((rows) => rows.map((row) => [row.getAttribute('role'), row.getAttribute('aria-label')])), [1, 2, 3].map((number) => ['group', `Rule ${number}`]));
      const extension = page.locator('[data-rule-ext="1"]');
      await extension.fill('.CSV');
      await extension.press('Tab');
      await button('Remove rule 2 for csv').waitFor();
      await button('Remove rule 1 for log').click();
      await button('Remove rule 1 for csv').waitFor();
      await button('Remove rule 2').click();
      assert.deepEqual((await stored(page, 'preferences')).watchRules, [{ ext: 'csv', action: 'drop' }]);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'Stop in another tab ends the tool that works on a file of the watched folder, but not a run of the user',
    async run({ open, fixtures }) {
      const pdf = Buffer.concat([await readFile(join(await fixtures(), 'document.pdf')), Buffer.alloc(3000, 32)]);
      // A folder of the private file storage stands in for one on disk. window.hold() makes the page wait with the whole
      // content of a file until window.release(). In Firefox, LocalKit itself has compared the content before the tool opens.
      const init = `{ const { setInterval } = window, { arrayBuffer } = Blob.prototype;
        window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('inbox', { create: true });
        if (window.FileSystemHandle) FileSystemHandle.prototype.queryPermission ||= async () => 'granted'; // only Chromium has it
        window.setInterval = (act, every, ...rest) => setInterval(act, every === 4000 ? 250 : every, ...rest);
        let open = Promise.resolve(), go;
        window.hold = () => { window.waits = 0; open = new Promise((done) => { go = done; }); };
        window.release = () => { go(); open = Promise.resolve(); };
        Blob.prototype.arrayBuffer = async function () { if (this.size > 2048 && location.hash.startsWith('#/tool/')) { window.waits++; await open; } return arrayBuffer.call(this); };
        if (!localStorage.getItem('localkit:preferences')) localStorage.setItem('localkit:preferences', JSON.stringify({ watchRules: [{ ext: 'pdf', action: 'tool:pdf-to-text' }, { ext: 'csv', action: 'tool:csv-to-json' }, { ext: 'txt', action: 'tool:word-counter' }] })); }`;
      const click = (page, action) => page.locator(`[data-action="${action}"]`).evaluate((node) => node.click());
      const rows = async (page) => (await stored(page, 'your-files') || []).map((row) => row.name);
      const waiting = (page) => until(() => page.evaluate(() => window.waits), (count) => count > 0, 'the file is not read');
      const rest = () => new Promise((resolve) => setTimeout(resolve, 1500));
      for (const [name, tool, data, own] of [['a.pdf', 'pdf-to-text', pdf], ['a.csv', 'csv-to-json', `a,b\n${'1,2\n'.repeat(1000)}`], ['a.txt', 'word-counter', 'word '.repeat(1000)], ['b.pdf', 'pdf-to-text', pdf, true]]) {
        const { page, context, origin } = await open({ init }), other = await context.newPage();
        const load = async (tab) => { await tab.goto('about:blank'); await tab.goto(`${origin}/#/settings`); await tab.locator('[data-action="watch-pick"]').waitFor({ state: 'attached' }); };
        await load(page);
        await load(other);
        await click(page, 'watch-pick');
        await until(() => page.locator('[data-watch-status]').textContent(), (text) => /watching "inbox"/.test(text), 'the folder is not watched');
        // The other tab can be older than the watching, or be opened while it goes on.
        if (tool === 'csv-to-json') { await load(other); await until(() => other.locator('[data-watch-status]').textContent(), (text) => /another LocalKit tab is watching/.test(text), 'the other tab does not know the folder'); }
        await page.evaluate(() => window.hold());
        await page.evaluate(async ([name, data]) => {
          const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('inbox', { create: true }), writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
          await writable.write(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
          await writable.close();
        }, [name, Buffer.from(data).toString('base64')]);
        await until(() => route(page), (hash) => hash === `#/tool/${tool}`, `${name}: the tool does not open`);
        await waiting(page);
        if (own) {
          // The file is done, and the user runs the tool once more.
          await page.evaluate(() => window.release());
          await until(() => rows(page), ([first]) => first === 'b.txt', 'no result for the watched file');
          await page.evaluate(() => window.hold());
          await run(page);
          await waiting(page);
        }
        await click(other, 'watch-stop');
        await until(() => notice(other), (text) => /stopped/.test(text), 'no message about stopping');
        if (own) {
          await page.evaluate(() => window.release());
          await until(() => rows(page), (list) => list.length === 2, 'the run of the user has ended');
          continue;
        }
        await shows(page, 0, /^Stopped, because the folder is no longer watched\.$/);
        assert.equal(await page.locator('#tool-form[aria-busy]').count(), 0);
        await page.evaluate(() => window.release());
        await rest();
        assert.deepEqual([await rows(page), await resultOf(page, 0)], [[], 'Stopped, because the folder is no longer watched.'], name);
        // The tool can be used as always.
        if (tool === 'pdf-to-text') {
          await run(page);
          await until(() => rows(page), ([first]) => first === 'a.txt', 'the tool does not run any more');
        }
      }
    },
  },
  {
    tool: 'eol-fixer',
    name: 'a very short text with a stray zero byte is a text for the tools',
    async run({ open }) {
      const { page, runTool, openTool } = await open(), files = { name: 'zero.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,\0\n') };
      await runTool('eol-fixer', { files, eol: 'CRLF' });
      const saved = page.waitForEvent('download');
      await page.locator('#result [data-download], #result a[download]').first().click();
      assert.equal(Buffer.concat(await (await (await saved).createReadStream()).toArray()).toString('latin1'), 'a,b\r\n1,\0\r\n');
      // Dropped on the page, it goes to a tool for texts.
      await openTool('word-counter');
      await give(page, 'drop', [{ name: 'zero.txt', type: 'text/plain', base64: files.buffer.toString('base64') }]);
      await until(() => field(page, 'input').inputValue(), (text) => text.startsWith('a,b\n1,'), 'the text does not arrive');
    },
  },
  {
    tool: 'cbor-viewer',
    name: 'more than two digits after \\x are refused, and bytes written with two are read',
    async run({ open }) {
      const { page, runTool } = await open({ plainHttp: true }), file = { name: 'a.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('xxxx') };
      for (const [tool, name, more] of [['cbor-viewer', 'input', {}], ['hex-patcher', 'patch', { files: file }]]) {
        await runTool(tool, { ...more, [name]: '\\x43af' });
        assert.equal(await resultOf(page, 0), '"\\x43af" has more than two digits after \\x. Write each byte as \\x and two digits.', tool);
        await runTool(tool, { ...more, [name]: '\\x61\\x61' });
        assert.ok(!(await resultOf(page, 0)).includes('more than two digits'), tool);
      }
    },
  },
];
