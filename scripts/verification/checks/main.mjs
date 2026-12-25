// The tool page around a run: presets, chains, links, the run history and the banner of a dropped file, and stored data
// while the server does not answer.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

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
];
