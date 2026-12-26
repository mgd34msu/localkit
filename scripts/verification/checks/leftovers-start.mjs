// Watched folders, the Recipes page, camera and screen pictures, Run history and recent files where the user stops,
// clears or pastes something while the app is still busy.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const pause = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const store = (values) => `for (const [key, value] of Object.entries(${JSON.stringify(values)})) if (!localStorage.getItem('localkit:' + key)) localStorage.setItem('localkit:' + key, JSON.stringify(value));`;
const notice = (page) => page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent || '');
const go = (page, hash) => page.evaluate((next) => { location.hash = next; }, hash);
const press = (page, selector) => page.locator(selector).first().evaluate((node) => node.click());
async function until(look, what, timeout = 20000) {
  for (const end = Date.now() + timeout; !await look(); await pause(50)) assert.ok(Date.now() < end, what);
}
async function visit(session, hash, ready = '#main > *') {
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/${hash}`);
  await session.page.waitForSelector(ready, { state: 'attached' });
  return session.page;
}
const paste = (page, selector, files, text = '') => page.evaluate(([target, list, words]) => {
  const clipboardData = new DataTransfer();
  for (const [name, content, type = 'text/plain'] of list) clipboardData.items.add(new File([content], name, { type }));
  if (words) clipboardData.setData('text/plain', words);
  const node = document.querySelector(target);
  node.focus();
  return !node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, [selector, files, text]);

// A folder of the private file storage stands in for one on disk, and it is read four times a second. window.hold(kind)
// makes 'folder', the first look into a file or 'file', its whole content, wait until window.release().
const folders = (rules) => `${store({ preferences: { watchRules: rules } })}
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.nextFolder || 'inbox', { create: true });
  if (window.FileSystemHandle) FileSystemHandle.prototype.queryPermission ||= async () => 'granted'; // only Chromium has it
  { const { setInterval } = window; window.setInterval = (act, every, ...rest) => setInterval(act, every === 4000 ? 250 : every, ...rest); }
  window.said = [];
  addEventListener('DOMContentLoaded', () => new MutationObserver(() => {
    const text = document.querySelector('#notice:not([hidden])')?.textContent;
    if (text && text !== window.said.at(-1)) window.said.push(text);
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true }));
  { let held = '', open = Promise.resolve(), go;
    window.waits = 0;
    window.hold = (kind) => { held = kind; open = new Promise((done) => { go = done; }); };
    window.release = () => { held = ''; go(); };
    // The first look at a new file reads its start, but all of a small file where the page compares its content, as in Firefox.
    const wait = (kind) => { if (kind !== held && !(held === 'start' && kind === 'file')) return Promise.resolve(); window.waits++; return open; };
    const { values } = FileSystemDirectoryHandle.prototype, { arrayBuffer } = Blob.prototype;
    // While files are written, the folder is not read, so that they come in one batch also on a slow computer.
    window.reading = 0;
    FileSystemDirectoryHandle.prototype.values = async function* () { await wait('folder'); await window.writing; window.reading++; try { yield* values.call(this); } finally { window.reading--; } };
    Blob.prototype.arrayBuffer = async function () { await wait(this.size > 2048 ? 'file' : 'start'); return arrayBuffer.call(this); }; }`;
const write = (page, files, folder = 'inbox') => page.evaluate(async ([name, entries]) => {
  const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  let written;
  window.writing = new Promise((done) => { written = done; });
  while (window.reading) await new Promise((done) => setTimeout(done, 5));
  for (const [title, data] of entries) {
    const writable = await (await directory.getFileHandle(title, { create: true })).createWritable();
    await writable.write(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
    await writable.close();
  }
  written();
}, [folder, Object.entries(files).map(([name, content]) => [name, Buffer.from(content).toString('base64')])]);
const said = (page) => page.evaluate(() => window.said);
const status = async (page) => (await page.locator('.watch-section', { hasText: 'Watch folder' }).innerText()).match(/Status: (.*?)(?:\. |$)/)[1];
const results = async (page) => (await stored(page, 'your-files') || []).map((row) => row.name);
async function watching(open, rules) {
  const session = await open({ init: folders(rules) }), page = await visit(session, '#/settings', '[data-action="watch-pick"]');
  await press(page, '[data-action="watch-pick"]');
  await until(async () => /watching "inbox"/.test(await status(page)), 'the folder is not watched');
  return page;
}

export const checks = [
  {
    tool: 'word-counter',
    name: 'Stop while a folder is read for the first time ends the watching, and another folder can be watched',
    async run({ open }) {
      const page = await visit(await open({ init: folders([{ ext: 'txt', action: 'tool:word-counter' }]) }), '#/settings', '[data-action="watch-pick"]');
      await page.evaluate(() => window.hold('folder'));
      await press(page, '[data-action="watch-pick"]');
      await until(() => page.evaluate(() => window.waits > 0), 'the folder is not read');
      await press(page, '[data-action="watch-stop"]');
      await until(async () => /stopped/.test(await notice(page)), 'no message about stopping');
      await page.evaluate(() => window.release());
      await write(page, { 'late.txt': 'one two three' });
      await pause(2500);
      assert.deepEqual([await page.evaluate(() => location.hash), await said(page), await status(page)], ['#/settings', ['Folder watching stopped.'], 'not watching']);
      // A folder that is picked while another one is still read takes its place.
      await page.evaluate(() => { window.waits = 0; window.hold('folder'); });
      await press(page, '[data-action="watch-pick"]');
      await until(() => page.evaluate(() => window.waits > 0), 'the folder is not read again');
      await press(page, '[data-action="watch-stop"]');
      await until(async () => /stopped/.test(await notice(page)), 'no second message');
      await page.evaluate(() => { window.nextFolder = 'second'; });
      await press(page, '[data-action="watch-pick"]');
      await until(() => page.evaluate(() => window.waits > 1), 'the second folder is not read');
      await page.evaluate(() => window.release());
      await until(async () => /watching "second"/.test(await status(page)), 'the second folder is not watched');
      await write(page, { 'first.txt': 'one two three' });
      await pause(2000);
      assert.equal(await page.evaluate(() => location.hash), '#/settings');
      await write(page, { 'second.txt': 'one two three' }, 'second');
      await until(async () => (await page.evaluate(() => location.hash)) === '#/tool/word-counter', 'the second folder is not used');
      assert.ok((await said(page)).includes('Watch: second.txt → Word Counter'));
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'Stop ends the work on files of a watched folder, also while a recipe runs or a new file is looked at',
    async run({ open, fixtures }) {
      const pdf = await readFile(join(await fixtures(), 'document.pdf'));
      for (const [kind, action] of [['file', 'recipe:pdf-text'], ['start', 'recipe:pdf-text'], ['start', 'tool:pdf-to-text']]) {
        const page = await watching(open, [{ ext: 'pdf', action }]);
        await page.evaluate((part) => window.hold(part), kind);
        await write(page, { 'a.pdf': Buffer.concat([pdf, Buffer.alloc(3000, 32)]) });
        await until(() => page.evaluate(() => window.waits > 0), 'the file is not read');
        await press(page, '[data-action="watch-stop"]');
        await until(async () => /stopped/.test(await notice(page)), 'no message about stopping');
        await page.evaluate(() => window.release());
        await pause(2500);
        assert.deepEqual([await page.evaluate(() => location.hash), (await said(page)).at(-1), await results(page)], ['#/settings', 'Folder watching stopped.', []], `${kind} ${action}`);
      }
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'a watched file that failed is named when the last file of the batch has no rule, and not counted again',
    async run({ open, fixtures }) {
      const page = await watching(open, [{ ext: 'pdf', action: 'tool:pdf-to-text' }]), pdf = await readFile(join(await fixtures(), 'document.pdf'));
      await write(page, { 'bad.pdf': 'not a pdf', 'x.csv': 'a,b\n1,2' });
      await until(async () => (await said(page)).some((text) => /x\.csv opened in the matching tool/.test(text)), 'x.csv is not opened');
      assert.equal((await said(page)).at(-1), 'Watch: x.csv opened in the matching tool. Failed: bad.pdf. bad.pdf could not be opened. It is damaged or not a PDF.');
      await write(page, { 'one.pdf': pdf, 'two.pdf': pdf });
      await until(async () => (await said(page)).some((text) => /files processed/.test(text)), 'no message about the second batch');
      assert.equal((await said(page)).at(-1), 'Watch: 2 files processed. The results are in Your Files.');
      await write(page, { 'y.csv': 'a,b\n1,2' });
      await until(async () => (await said(page)).some((text) => /y\.csv opened/.test(text)), 'y.csv is not opened');
      assert.equal((await said(page)).at(-1), 'Watch: y.csv opened in the matching tool');
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'the last message about a watched folder says why a recipe failed',
    async run({ open, fixtures }) {
      const page = await watching(open, [{ ext: 'pdf', action: 'recipe:pdf-text' }]), pdf = await readFile(join(await fixtures(), 'document.pdf'));
      const last = async (count, files) => {
        await write(page, files);
        await until(async () => (await said(page)).filter((text) => /files processed/.test(text)).length === count, `no message about batch ${count}`);
        return (await said(page)).at(-1);
      };
      const why = (name) => `Step 1 (PDF to Text): ${name} could not be opened. It is damaged or not a PDF.`;
      assert.equal(await last(1, { 'bad.pdf': 'not a pdf' }), `Watch: 0 of 1 files processed. Failed: bad.pdf. ${why('bad.pdf')}`);
      const text = await last(2, { 'one.pdf': 'not a pdf', 'two.pdf': pdf, 'three.pdf': 'not a pdf' });
      assert.match(text, /^Watch: 1 of 3 files processed\. Failed: (?:one\.pdf, three\.pdf|three\.pdf, one\.pdf)\. /);
      for (const name of ['one.pdf', 'three.pdf']) assert.ok(text.includes(` ${name}: ${why(name)}`), text);
    },
  },
  {
    tool: 'pdf-unlock',
    name: 'a recipe that is cancelled for a watched file does not count as processed, and only stored results are announced',
    async run({ open, fixtures }) {
      const pdf = await readFile(join(await fixtures(), 'document.pdf'));
      const recipe = { id: 'custom-U', title: 'Unlock', text: 'x', steps: [{ id: 'pdf-unlock', values: {}, ask: ['password'] }] };
      const session = await open({ init: store({ preferences: { watchRules: [{ ext: 'pdf', action: 'recipe:custom-U' }, { ext: 'pem', action: 'tool:pem-bundle-splitter' }], recipes: [recipe] } }) + folders([]) });
      const page = await visit(session, '#/settings', '[data-action="watch-pick"]');
      await press(page, '[data-action="watch-pick"]');
      await until(async () => /watching "inbox"/.test(await status(page)), 'the folder is not watched');
      await write(page, { 'a.pdf': pdf, 'b.pdf': pdf });
      for (const left of [1, 0]) {
        await page.waitForSelector('.secrets-dialog');
        await press(page, '.secrets-dialog [value=cancel]'); // A real click would make the next files wait.
        await until(async () => (await said(page)).filter((text) => /was not processed, because the recipe was cancelled/.test(text)).length === 2 - left, 'nothing is said about cancelling');
      }
      await pause(1000);
      assert.deepEqual((await said(page)).filter((text) => /files processed|Your Files/.test(text)), []);
      // The results of tools for keys are shown, but not stored.
      const block = '-----BEGIN PRIVATE KEY-----\nbm90LWEtcmVhbC1rZXk=\n-----END PRIVATE KEY-----\n';
      await write(page, { 'a.pem': block, 'b.pem': block });
      await until(async () => (await said(page)).some((text) => /files processed/.test(text)), 'no message about the second batch');
      assert.equal((await said(page)).at(-1), 'Watch: 2 files processed.');
      assert.deepEqual(await results(page), []);
    },
  },
  {
    tool: 'camera',
    name: 'a camera or screen picture that the browser cannot save is reported with what to do',
    async run({ open }) {
      const session = await open({ init: () => {
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (done, ...rest) { if (window.works) toBlob.call(this, done, ...rest); else setTimeout(done, 0, null); };
        navigator.mediaDevices.getDisplayMedia = async () => {
          const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 200 }), context = canvas.getContext('2d');
          setInterval(() => { context.fillStyle = '#fff'; context.fillRect(0, 0, 640, 200); context.fillStyle = '#000'; context.font = '64px sans-serif'; context.fillText('Lighthouse', 60, 120); }, 50);
          return canvas.captureStream(20);
        };
      } });
      const page = await visit(session, '#/', '[data-action="camera-intake"]');
      const capture = async () => {
        await page.click('[data-action="camera-intake"]');
        await page.waitForFunction(() => document.querySelector('.camera-intake video')?.videoWidth > 0);
        await page.click('.camera-intake [data-capture]');
      };
      await capture();
      await until(() => notice(page), 'no message about the camera');
      assert.equal(await notice(page), 'The browser could not save the photo. Try again.');
      assert.equal(await page.locator('.camera-intake').count(), 0);
      await page.evaluate(() => { window.works = true; });
      await capture();
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
      await visit(session, '#/tool/word-counter', '[data-action="screen-ocr"]');
      await page.click('[data-action="screen-ocr"]');
      await until(async () => /Screen OCR failed/.test(await notice(page)), 'no message about the screen');
      assert.equal(await notice(page), 'Screen OCR failed: The browser could not save a picture of the screen. Choose a smaller window.');
      await page.evaluate(() => { window.works = true; });
      await page.click('[data-action="screen-ocr"]');
      await until(async () => /Lighthouse/.test(await page.locator('#result').innerText()), 'the text on the screen is not read', 40000);
    },
  },
  {
    tool: 'word-counter',
    name: 'Run long after typing adds no second entry for the same input to Run history',
    async run({ open }) {
      const session = await open({ init: () => { const { now } = Date; window.later = 0; Date.now = () => now() + window.later; } });
      const page = await session.openTool('word-counter'), field = page.locator('#tool-form [name="input"]').first();
      const entries = () => page.locator('[data-run-history]').count();
      const shows = (count) => until(async () => new RegExp(`Words\\s*${count}\\b`).test(await page.locator('#result').first().innerText()), `${count} words are not shown`);
      const later = () => page.evaluate(() => { window.later += 11000; });
      await field.fill('one two');
      await shows(2);
      await later();
      await page.click('#run');
      await pause(500);
      assert.equal(await entries(), 1, 'typed and then run');
      await later();
      // Another input is another entry.
      await field.fill('one two three');
      await shows(3);
      await later();
      await page.click('#run');
      await pause(500);
      assert.equal(await entries(), 2, 'a second input');
      await page.locator('[data-run-history]').last().click();
      await shows(2);
    },
  },
  {
    tool: 'csv-to-json',
    name: 'Document Studio and Vault Studio are offered for their own files and not for every JSON file',
    async run({ open }) {
      const session = await open(), offered = (attribute) => page.locator(`[${attribute}]`).evaluateAll((all, name) => all.map((node) => node.getAttribute(name)), attribute);
      await session.runTool('csv-to-json', { input: 'a,b\n1,2' });
      const { page } = session;
      await until(async () => (await results(page)).includes('data.json'), 'the result is not in Your Files');
      await page.click('[data-action="send-to"]');
      await page.waitForSelector('[data-send-to]');
      assert.ok(!(await offered('data-send-to')).includes('document-suite'), 'in Send result to another tool');
      // In Your Files, a document that Document Studio has saved is still offered and opens there.
      await session.openTool('document-suite');
      await page.waitForSelector('[data-doc-title]');
      await page.locator('[data-doc-title]').evaluate((node) => { node.value = 'Lighthouse repair'; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); });
      await press(page, '[data-export-spec]');
      await until(async () => (await results(page)).includes('document-spec.json'), 'the document is not in Your Files');
      // Also under another name.
      await page.evaluate(() => { const rows = JSON.parse(localStorage.getItem('localkit:your-files')); rows.find((row) => row.name === 'document-spec.json').name = 'Lighthouse.json'; rows.push({ ...rows.find((row) => row.name === 'data.json'), id: 'old', name: 'vault-backup.json', tool: 'vault-suite' }); localStorage.setItem('localkit:your-files', JSON.stringify(rows)); });
      await visit(session, '#/gallery', '[data-lib-name]');
      const targets = async (name) => {
        const row = page.locator('[data-lib-row]', { has: page.locator('[data-lib-name]', { hasText: name }) });
        await row.locator('[data-action="lib-open-with"]').click();
        await page.waitForSelector('[data-lib-target]');
        return offered('data-lib-target');
      };
      const forData = await targets('data.json');
      assert.ok(forData.includes('data-suite'));
      assert.deepEqual(forData.filter((id) => /^(?:document|vault)-suite$/.test(id)), [], 'in Your Files');
      await page.evaluate(() => document.querySelector('#lib-open-dialog').close());
      assert.ok((await targets('vault-backup.json')).includes('vault-suite'), 'a backup that 1.1.0 kept');
      await page.evaluate(() => document.querySelector('#lib-open-dialog').close());
      assert.ok((await targets('Lighthouse.json')).includes('document-suite'), 'its own document');
      await page.click('[data-lib-target="document-suite"]');
      await until(async () => await page.locator('[data-doc-title]').inputValue().catch(() => '') === 'Lighthouse repair', 'the document is not opened');
    },
  },
  {
    tool: 'text-cleaner',
    name: 'a file pasted into a field of the Recipes page becomes the input, and text is pasted as before',
    async run({ open }) {
      const page = await visit(await open(), '#/recipes', '#recipe-input'), files = () => page.locator('#recipe-files').evaluate((node) => [...node.files].map((file) => file.name).join());
      for (const [at, selector] of ['#recipe-input', '#recipe-files', '[data-recipe-draft-name]', '#recipe-batch', '.recipe-list'].entries()) {
        assert.ok(await paste(page, selector, [[`file${at}.txt`, 'words']]), selector);
        await until(async () => await files() === `file${at}.txt`, `the file pasted into ${selector} is not used`);
        assert.match(await notice(page), new RegExp(`Input of the recipe: file${at}\\.txt`));
      }
      assert.equal(await page.locator('#recipe-input').inputValue(), '');
      // The browser itself pastes text, also when the clipboard holds a file as well.
      assert.equal(await paste(page, '#recipe-input', [], 'words'), false);
      assert.equal(await paste(page, '#recipe-input', [['both.txt', 'x']], 'words'), false);
      assert.equal(await files(), 'file4.txt');
      assert.equal(await page.evaluate(() => location.hash), '#/recipes');
    },
  },
  {
    tool: 'csv-to-json',
    name: 'a file pasted into a field of a tool is added to the tool when it takes the file, and text is pasted as before',
    async run({ open }) {
      const session = await open(), at = (page) => page.evaluate(() => [location.hash, [...document.querySelectorAll('#tool-form [data-selected] span')].map((node) => node.textContent).join()]);
      const page = await session.openTool('csv-to-json');
      for (const selector of ['#tool-form textarea', '#tool-form input[type=file]']) {
        assert.ok(await paste(page, selector, [['x.csv', 'a,b\n1,2']]), selector);
        await until(async () => (await at(page))[1] === 'x.csv', `nothing is selected after pasting into ${selector}`);
        assert.equal(await notice(page), 'Added to CSV to JSON');
        await pause(100);
        assert.equal(await page.locator('.clipboard-suggest-bar').count(), 0);
        await page.click('[data-remove-file]');
      }
      // The browser itself pastes text, also when the clipboard holds a file as well.
      assert.equal(await paste(page, '#tool-form textarea', [], 'words'), false);
      assert.equal(await paste(page, '#tool-form textarea', [['both.csv', 'a,b']], 'a,b'), false);
      // A field outside of the tools, and files that no tool here takes.
      await page.evaluate(() => { document.querySelector('#main').insertAdjacentHTML('beforeend', '<input id="elsewhere">'); });
      assert.equal(await paste(page, '#elsewhere', [['x.csv', 'a,b']]), false);
      assert.deepEqual(await at(page), ['#/tool/csv-to-json', '']);
      await session.openTool('image-resize');
      // Whether a tool takes a file is known only after a look into it.
      await paste(page, '#tool-form input[type=number]', [['notes.txt', 'x']]);
      await until(async () => await notice(page) === 'notes.txt cannot be used here. It does not fit a tool on this page.', 'no message about the file');
      assert.deepEqual(await at(page), ['#/tool/image-resize', '']);
      assert.ok(await paste(page, '#tool-form input[type=number]', [['x.gif', 'GIF89a\x01\0\x01\0', 'image/gif']]));
      await until(async () => (await at(page))[1] === 'x.gif', 'the picture is not added');
      // In a chain, a file goes to the tool whose field has the focus, and otherwise to the first one that takes it.
      await visit(session, '#/tool/csv-to-json?chain=json-to-csv', '#tool-form textarea');
      await until(() => page.evaluate(() => document.querySelectorAll('#tool-form').length === 2), 'the second tool is not shown');
      await page.evaluate(() => { document.querySelectorAll('#tool-form')[1].querySelector('textarea').id = 'second'; });
      assert.ok(await paste(page, '#second', [['y.json', '[{"a":1}]']]));
      await until(async () => (await at(page))[1] === 'y.json', 'the file is not added to the second tool');
      assert.equal(await notice(page), 'Added to JSON to CSV');
    },
  },
  {
    tool: 'word-counter',
    name: 'files that Your Files does not keep are not read for it',
    async run({ open }) {
      const init = (prefs) => `${store({ preferences: prefs })}
        window.read = [];
        { const { fetch } = window, { blob } = Response.prototype;
          window.fetch = (address, ...rest) => { if (String(address).startsWith('blob:')) window.read.push('asked'); return fetch(address, ...rest); };
          Response.prototype.blob = async function () { const content = await blob.call(this); if (this.url.startsWith('blob:')) window.read.push(content.size); return content; }; }`;
      const show = (page, megabytes, name) => page.evaluate(([count, title]) => {
        const link = Object.assign(document.createElement('a'), { download: title, href: URL.createObjectURL(new Blob(Array(count).fill(new Uint8Array(1048576)))) });
        document.querySelector('#main').append(link);
      }, [megabytes, name]);
      const off = await visit(await open({ init: init({ keepResults: false }) }), '#/privacy');
      await show(off, 1, 'off.bin');
      await pause(500);
      assert.deepEqual(await off.evaluate(() => window.read), [], 'while keeping results is switched off');
      const on = await visit(await open({ init: init({}) }), '#/privacy');
      await show(on, 101, 'large.bin');
      await show(on, 1, 'small.bin');
      await until(async () => (await results(on)).includes('small.bin'), 'a small file is not kept');
      await pause(500);
      assert.deepEqual([await results(on), await on.evaluate(() => window.read.filter(Number))], [['small.bin'], [1048576]]);
    },
  },
  {
    tool: 'keyword-extractor',
    name: 'the Recipes page lists every recipe once',
    async run({ open }) {
      const page = await visit(await open(), '#/recipes', '.recipe-row'), titles = await page.locator('.recipe-row strong').allInnerTexts();
      assert.deepEqual(titles.filter((title, at) => titles.indexOf(title) !== at), []);
      for (const title of ['PDF: compress, then linearize', 'JSON to XML', 'PDF text to keywords', 'Scan to summary', 'Archive secret scan', 'CSV to SQL query']) assert.ok(titles.includes(title), title);
    },
  },
  {
    tool: 'csv-studio',
    name: 'columns of ticket numbers and of amounts of money are sorted by value',
    async run({ open }) {
      const session = await open();
      for (const cells of [['USD $900K', 'USD $1.2M'], ['TOP-1', 'TOP-2', 'TOP-10'], ['5-CAD', '10-CAD', '101-CAD'], ['US $900K', 'US $5M'], ['CHF 900.–', "CHF 1'200.–"], ['$12345678901234567', '$12345678901234568', '$12345678901234569']]) {
        const { table } = await session.runTool('csv-studio', { input: ['key,what', ...cells.toReversed().map((cell) => cell + ',x')].join('\n'), sort: 'key' });
        assert.deepEqual(table.map(([cell]) => cell), cells);
        // The heading of the result table turns the order round.
        const order = () => session.page.locator('#result tbody tr td:first-child').allInnerTexts();
        for (const wanted of [cells, cells.toReversed()]) {
          await session.page.locator('#result th button').first().click();
          await until(async () => (await order()).join() === wanted.join(), `the heading does not sort ${wanted.join(', ')}`);
        }
      }
    },
  },
  {
    tool: 'bank-statement-normalizer',
    name: 'whole francs and amounts with a sign and a code are read from a bank statement',
    async run({ open }) {
      const { table } = await (await open()).runTool('bank-statement-normalizer', { input: "Date,Description,Amount\n1,a,CHF 1'200.–\n2,b,-CHF 900.–\n3,c,USD $5.50" });
      assert.deepEqual(table.map((row) => Number(row[2])), [1200, -900, 5.5]);
    },
  },
  ...[['Clear history', '[data-action="clear-history"]', true], ['switching the list off', '[data-preference="remember"]'], ['deleting the key', '[data-key="localkit:recent"]']]
    .flatMap(([how, clear, twice]) => (twice ? [false, true] : [false]).flatMap((plainHttp) => [false, true].map((other) => ({
      tool: 'file-inspector',
      name: `recent files stay cleared when a file copy is finished afterwards: ${how}${other ? ' in another tab' : ''}${plainHttp ? ' over plain HTTP' : ''}`,
      async run({ open }) {
        const session = await open({ plainHttp, init: `${store({ preferences: { remember: true, copies: true }, recent: [{ id: 'old~1~1', name: 'old', size: 1, time: 1, saved: false, tool: 'file-inspector' }] })}
          { let go; const wait = new Promise((done) => { go = done; }), late = () => window.held && (window.waits++, true);
            window.waits = 0; window.held = false; window.finishCopy = () => { window.held = false; go(); };
            if (window.FileSystemFileHandle) { const create = FileSystemFileHandle.prototype.createWritable, { removeEntry } = FileSystemDirectoryHandle.prototype;
              FileSystemFileHandle.prototype.createWritable = async function (...rest) { if (late()) await wait; return create.apply(this, rest); };
              // Deleting takes longer than the rest of the copy.
              FileSystemDirectoryHandle.prototype.removeEntry = async function (...rest) { if (window.slow) await new Promise((done) => setTimeout(done, 1500)); return removeEntry.apply(this, rest); }; }
            // Reading one byte of the file comes before writing the copy to IndexedDB. In Firefox the page reads all of a small file for it.
            const byte = 'mozGetMetadata' in HTMLMediaElement.prototype ? 5000 : 1;
            const { arrayBuffer } = Blob.prototype; Blob.prototype.arrayBuffer = async function () { if (this.size === byte && !window.FileSystemFileHandle?.prototype.createWritable && late()) await wait; return arrayBuffer.call(this); }; }` });
        const page = await session.openTool('file-inspector');
        const choose = (name) => page.locator('#tool-form input[type=file]').first().setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(5000) });
        const names = async () => (await stored(page, 'recent') || []).map((row) => row.name);
        await page.evaluate(() => { window.held = true; });
        await choose('late.bin');
        await until(() => page.evaluate(() => window.waits > 0), 'the copy is not held back');
        const place = other ? await session.context.newPage() : page;
        if (other) { place.on('dialog', (dialog) => dialog.accept()); await place.goto(`${session.origin}/#/settings`); } else await go(page, '#/settings');
        await place.waitForSelector('[data-action="storage-info"]', { state: 'attached' });
        if (clear.includes('data-key')) await press(place, '[data-action="storage-info"]');
        await place.waitForSelector(clear, { state: 'attached' });
        await place.evaluate(() => { window.slow = true; });
        await press(place, clear);
        // The copy is finished while the clearing is still going on.
        await until(async () => !(await names()).length, 'the list is not cleared');
        await page.evaluate(() => window.finishCopy());
        await pause(2500);
        assert.deepEqual(await names(), []);
        const files = await page.evaluate(async () => {
          const found = [];
          try { for await (const [name] of (await navigator.storage.getDirectory()).entries()) found.push(name); } catch { /* not over plain HTTP */ }
          const database = await new Promise((done) => { const request = indexedDB.open('localkit-files', 1); request.onupgradeneeded = () => request.result.createObjectStore('files'); request.onsuccess = () => done(request.result); });
          const keys = await new Promise((done) => { const request = database.transaction('files').objectStore('files').getAllKeys(); request.onsuccess = () => done(request.result); });
          database.close();
          return [...found, ...keys].filter((name) => /late/.test(name));
        });
        assert.deepEqual(files, [], 'a copy stays stored');
        // Files that are opened later are listed again, with their copies.
        await place.evaluate(() => { window.slow = false; });
        if (clear.includes('remember')) {
          await press(place, clear);
          const on = (tab, name) => until(() => tab.locator(`[data-preference="${name}"]`).evaluate((box) => box.checked && !box.disabled), `${name} is not on`);
          await on(place, 'remember');
          await place.evaluate(() => { const box = document.querySelector('[data-preference="copies"]'); if (!box.checked) box.click(); });
          // The tab that opens the next file hears of both switches a moment later.
          await go(page, '#/settings');
          await page.waitForSelector('[data-preference="copies"]', { state: 'attached' });
          for (const name of ['remember', 'copies']) await on(page, name);
        }
        await go(page, '#/tool/file-inspector');
        await page.waitForSelector('#tool-form input[type=file]', { state: 'attached' });
        await choose('next.bin');
        await until(async () => (await stored(page, 'recent') || []).some((row) => row.name === 'next.bin' && row.saved), 'the next file is not listed with its copy');
        assert.deepEqual(await names(), ['next.bin']);
      },
    })))),
];
