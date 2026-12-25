// The home page, Settings, drafts, history and search where the app reacts to what changed or to what the browser refuses.
import assert from 'node:assert/strict';

const PHONE = { width: 390, height: 800 };
const LONG = 'Quarterly_report_northern_region_2026_final_version.pdf';
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const store = (values) => `for (const [key, value] of Object.entries(${JSON.stringify(values)})) if (!localStorage.getItem('localkit:' + key)) localStorage.setItem('localkit:' + key, JSON.stringify(value));`;
const notice = (page) => page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent || '');
const headings = (page) => page.locator('#main h2').allInnerTexts();
async function visit({ page, origin }, hash, ready = '#main > *') {
  await page.goto('about:blank');
  await page.goto(`${origin}/${hash}`);
  await page.waitForSelector(ready, { state: 'attached' });
  return page;
}
// For pages in the background, where the browser draws nothing and waitForFunction can wait forever.
async function until(look, what) {
  for (let i = 0; i < 300; i++) { if (await look()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(what);
}
const go = (page, hash) => page.evaluate((next) => { location.hash = next; }, hash);
const input = (page) => page.locator('#tool-form [name="input"]');
const choose = (page, files) => page.evaluate((list) => {
  const transfer = new DataTransfer(), field = document.querySelector('#tool-form input[type=file]');
  for (const [name, size] of list) transfer.items.add(new File([new Uint8Array(size)], name, { lastModified: 1e12 }));
  field.files = transfer.files;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}, files);
// What a browser does that blocks site data.
const blockStorage = () => {
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); } });
};

export const checks = [
  {
    tool: 'text-suite',
    name: 'every kind of page opens in a browser that blocks site data',
    async run({ open }) {
      const session = await open({ init: blockStorage });
      for (const id of ['text-suite', 'image-editor', 'vault-suite', 'data-suite', 'kanban-board', 'word-counter']) {
        const page = await session.openTool(id);
        await page.waitForSelector('#tool-form, #tool-widget :is(button, input, textarea)', { state: 'attached' });
        assert.equal(await page.locator('[data-load-problem]').count(), 0, id);
      }
      await input(session.page).fill('one two');
      await session.page.click('#run');
      await session.page.waitForSelector('#result .stats');
      for (const hash of ['', 'browse', 'favorites', 'recent', 'recipes', 'whats-new', 'gallery', 'guide', 'admin', 'privacy', 'category/pdf', 'settings']) {
        await go(session.page, '#/' + hash);
        await session.page.waitForTimeout(150);
        assert.ok((await session.page.locator('#main').innerText()).length > 40, hash);
      }
      await session.page.click('[data-action="storage-info"]');
      await session.page.waitForSelector('#storage-info p');
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'image-compress',
    name: 'a star on the home page shows at once in Favorites, Getting started and Collections',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '[data-collection-name]');
      const look = async () => [await page.locator('[data-action="create-collection"]').isEnabled(), (await headings(page)).some((text) => /Favorites/.test(text)), await page.locator('.onboard-list .done', { hasText: 'Star a tool' }).count()];
      assert.deepEqual(await look(), [false, false, 0]);
      await page.fill('input[data-collection-name]', 'Half typed');
      await page.locator('#main [data-star]').first().focus();
      await page.keyboard.press('Enter');
      await until(async () => (await look())[0], 'the button stays disabled');
      assert.deepEqual(await look(), [true, true, 1]);
      assert.equal(await page.inputValue('input[data-collection-name]'), 'Half typed');
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-pressed')), 'true', 'the focus stays on the star');
      await page.locator('#main [data-star].is-favorite').first().click();
      await until(async () => !(await look())[0], 'the button stays enabled without favorites');
      assert.deepEqual(await look(), [false, false, 1]);
      assert.deepEqual(await stored(page, 'favorites'), []);
    },
  },
  {
    tool: 'file-inspector',
    name: 'a file copy that is finished after the user has gone back shows on the home page and in Recent',
    async run({ open }) {
      for (const hash of ['#/', '#/recent']) {
        const session = await open({ plainHttp: true, init: `${store({ preferences: { copies: true } })}
          { const read = Blob.prototype.arrayBuffer, wait = new Promise((done) => { window.finishCopy = done; });
            Blob.prototype.arrayBuffer = async function () { if (this.size === 1) await wait; return read.call(this); }; }` });
        const page = await session.openTool('file-inspector');
        await choose(page, [['late.bin', 5000]]);
        await go(page, hash);
        await page.waitForSelector('#main:not(:has(#tool-form))');
        await page.evaluate(() => window.finishCopy());
        await until(async () => (await page.locator('#main').innerText()).includes('late.bin'), `${hash} does not show the file`);
        if (hash === '#/') await until(async () => (await headings(page)).some((text) => /File tray/.test(text)), 'the file tray does not show');
      }
    },
  },
  {
    tool: 'zip-create',
    name: 'of many files only the copies that stay in the list are written',
    async run({ open }) {
      const session = await open({ plainHttp: true, init: `${store({ preferences: { copies: true } })}
        window.written = []; { const { put } = IDBObjectStore.prototype; IDBObjectStore.prototype.put = function (value, key) { if (value instanceof Blob) window.written.push(value.name); return put.call(this, value, key); }; }` });
      const page = await session.openTool('zip-create');
      await choose(page, Array.from({ length: 60 }, (_, i) => [`photo-${i}.jpg`, 2000]));
      await until(async () => (await stored(page, 'recent'))?.filter((row) => row.saved).length === 24, 'the copies are not listed');
      await page.waitForTimeout(300);
      const written = await page.evaluate(() => window.written);
      assert.equal(written.length, 24);
      assert.deepEqual((await stored(page, 'recent')).map((row) => row.name).sort(), written.toSorted());
      assert.ok(written.includes('photo-59.jpg'));
    },
  },
  {
    tool: 'text-cleaner',
    name: 'a text that is too long for a draft removes the older draft and says so once',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-cleaner');
      await input(page).fill('old text');
      await until(async () => (await stored(page, 'draft:text-cleaner'))?.input === 'old text', 'no draft');
      const type = (text) => input(page).evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, text);
      await type('new '.repeat(60000));
      await until(async () => /too long to be kept as a draft/.test(await notice(page)), 'nothing is said');
      assert.match(await notice(page), /It is gone when you leave this tool or load the page again\.$/);
      assert.equal(await stored(page, 'draft:text-cleaner'), null);
      await page.evaluate(() => { document.querySelector('#notice').textContent = 'other'; });
      await type('new '.repeat(60001));
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#notice').textContent(), 'other', 'said again for every letter');
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.waitForSelector('[data-action="clear-history"]', { state: 'attached' });
      await page.evaluate(() => { location.hash = '#/tool/text-cleaner'; });
      await page.waitForSelector('#tool-form');
      assert.equal(await input(page).inputValue(), '', 'after leaving the tool');
      await page.reload();
      await page.waitForSelector('#tool-form');
      assert.equal(await input(page).inputValue(), '');
      await input(page).fill('short again');
      await until(async () => (await stored(page, 'draft:text-cleaner'))?.input === 'short again', 'short texts are not kept any more');
    },
  },
  {
    tool: 'text-cleaner',
    name: 'the QR button gives the reason for a Chinese text that is too long, and a code for every text that fits',
    async run({ open }) {
      const session = await open();
      const chinese = (count) => '\u6c49\u5b57\u8868'.repeat(count / 3);
      const dialog = '#qr-result-dialog[open]';
      // Digits and capital letters take less than a byte each, so the texts of 2400 bytes that hold them fit.
      for (const [input, fits] of [[chinese(900), false], [chinese(777), true], [chinese(780), false], [chinese(600) + '1234567890'.repeat(60), true], [chinese(600) + 'ABCDEFGHIJ'.repeat(60), true], ['a'.repeat(1201), false]]) {
        await session.runTool('text-cleaner', { input });
        await session.page.evaluate(() => document.querySelector('#notice')?.replaceChildren());
        await session.page.click('[data-action="qr-result"]');
        if (fits) {
          await session.page.waitForSelector(`${dialog} img[src^="data:"]`);
          await session.page.click(`${dialog} [data-close-qr]`);
        } else await until(async () => await notice(session.page) === 'Result is too long for a QR code.', `the message is "${await notice(session.page)}"`);
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'Clear history also clears the most used tools',
    async run({ open }) {
      const session = await open();
      for (const id of ['word-counter', 'json-formatter', 'text-cleaner', 'uuid-generator']) await session.openTool(id);
      const page = await visit(session, '#/');
      assert.ok((await headings(page)).some((text) => /Most used/.test(text)));
      await go(page, '#/settings');
      await page.click('[data-action="clear-history"]');
      await until(async () => /History cleared/.test(await notice(page)), 'not cleared');
      assert.deepEqual([await stored(page, 'usage'), await stored(page, 'history'), await stored(page, 'recent')], [{}, [], []]);
      await go(page, '#/');
      await page.waitForSelector('.hero');
      assert.ok(!(await headings(page)).some((text) => /Most used/.test(text)));
      await session.openTool('uuid-generator');
      assert.deepEqual(await stored(page, 'usage'), { 'uuid-generator': 1 }, 'the next tool counts again');
    },
  },
  ...[['accept', null, ''], ['dismiss', { input: 'my private diary' }, 'my private diary']].map(([dialogs, left, shown]) => ({
    tool: 'word-counter',
    name: `turning off drafts asks about the stored ones, which ${dialogs === 'accept' ? 'are deleted' : 'stay when the user cancels'}`,
    async run({ open }) {
      const session = await open({ dialogs });
      const page = await session.openTool('word-counter');
      await input(page).fill('my private diary');
      await until(async () => (await stored(page, 'draft:word-counter'))?.input, 'no draft');
      await go(page, '#/settings');
      const drafts = page.locator('[data-preference="drafts"]');
      await drafts.evaluate((node) => node.click());
      await until(async () => /drafts/.test(await notice(page)), 'nothing is said');
      assert.equal(session.log.filter((line) => line.startsWith('dialog confirm')).length, 1);
      assert.equal((await stored(page, 'preferences')).drafts, false);
      assert.deepEqual(await stored(page, 'draft:word-counter'), left);
      await drafts.evaluate((node) => node.click());
      await go(page, '#/tool/word-counter');
      await page.waitForSelector('#tool-form');
      assert.equal(await input(page).inputValue(), shown);
    },
  })),
  {
    tool: 'habit-tracker',
    name: 'a widget that is open in another tab does not store its draft again after drafts were turned off',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('habit-tracker');
      const field = page.locator('#tool-widget input:not([type]), #tool-widget input[type="text"]').first();
      await field.fill('Private party');
      const key = await page.evaluate(async () => { for (let i = 0; i < 300; i++) { const found = Object.keys(localStorage).find((name) => name.startsWith('localkit:draft:') && localStorage.getItem(name).includes('Private party')); if (found) return found.slice(9); await new Promise((done) => setTimeout(done, 100)); } return null; });
      assert.ok(key, 'no draft');
      const other = await session.context.newPage();
      other.on('dialog', (dialog) => dialog.accept());
      await other.goto(session.origin + '/#/settings');
      await other.locator('[data-preference="drafts"]').evaluate((node) => node.click());
      await until(async () => /were deleted/.test(await notice(other)), 'not deleted');
      await other.waitForTimeout(1500);
      assert.equal(await stored(other, key), null);
      assert.equal(await field.inputValue(), 'Private party');
    },
  },
  {
    tool: 'word-counter',
    name: 'the Server page and Settings say so when the server does not answer',
    async run({ open }) {
      for (const [how, answer, reason] of [
        ['404', (route) => route.fulfill({ status: 404, body: 'Not found' }), /does not report/],
        ['its start page', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>Hello' }), /does not report/],
        ['no connection', (route) => route.abort(), /^Could not reach the server/],
      ]) {
        // Without a service worker, because Playwright cannot answer its requests in WebKit.
        const session = await open({ plainHttp: true });
        await session.context.route('**/api/stats', answer);
        const page = await visit(session, '#/admin');
        const texts = () => page.locator('[data-admin-status], [data-admin-paths], [data-admin-profile]').allInnerTexts();
        await until(async () => (await texts()).every((text) => reason.test(text)), `${how}: ${(await texts()).join(' | ')}`);
        await go(page, '#/settings');
        await until(async () => reason.test(await page.locator('[data-bind-current]').innerText()), how);
        assert.deepEqual(await page.locator('[data-tls-status], [data-password-status]').allTextContents(), ['', ''], how);
      }
    },
  },
  {
    tool: 'zip-extract',
    name: 'the sections of a filtered list stand in the order of their best answer',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/browse', '#catalog-filter');
      const sections = () => page.locator('.browse-section h2').allInnerTexts(), before = await sections();
      await page.fill('#catalog-filter', 'unzip');
      assert.equal(await page.locator('#catalog-items h3').first().innerText(), 'ZIP Extractor');
      await page.fill('#catalog-filter', '');
      assert.deepEqual(await sections(), before);
      await visit(session, '#/category/pdf', '#catalog-filter');
      await page.fill('#catalog-filter', 'merge pdf');
      assert.equal(await page.locator('#catalog-items h3').first().innerText(), 'Merge PDF');
    },
  },
  {
    tool: 'word-counter',
    name: 'a page of text in the search does not block the page',
    alone: true,
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '.global-search');
      await page.click('.global-search');
      const took = await page.evaluate((text) => {
        const field = document.querySelector('#search-input');
        field.value = text;
        const start = performance.now();
        field.dispatchEvent(new Event('input', { bubbles: true }));
        return performance.now() - start;
      }, 'Sehr geehrte Damen und Herren hiermit widerrufe ich den von mir abgeschlossenen Vertrag über den Kauf der folgenden Waren bestellt am zwölften Dezember '.repeat(12));
      assert.ok(took < 700, `${Math.round(took)} ms`);
      assert.match(await page.locator('#search-status').textContent(), /^No matching tools/);
    },
  },
  {
    tool: 'word-counter',
    name: 'the open menu of a phone lies over the notice about storage',
    async run({ open }) {
      const session = await open({ viewport: { width: 375, height: 700 }, init: blockStorage });
      const page = await visit(session, '#/', '.hero');
      await page.click('[data-action="theme"]');
      await page.waitForSelector('#storage-notice');
      await page.click('.menu-toggle');
      await page.waitForTimeout(400);
      const covered = await page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-link')].filter((link) => {
        link.scrollIntoView({ block: 'end' });
        const { left, bottom } = link.getBoundingClientRect();
        return !link.contains(document.elementFromPoint(left + 60, bottom - 6));
      }).map((link) => link.title));
      assert.deepEqual(covered, []);
      assert.equal(await page.evaluate(() => document.querySelector('#notices').inert), true);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await page.locator('#storage-notice button').click();
      assert.equal(await page.locator('#storage-notice').count(), 0);
    },
  },
  {
    tool: 'json-formatter',
    name: 'two tabs keep their own drafts of a recipe when one of them deletes other stored data',
    async run({ open }) {
      const session = await open(), name = '[data-recipe-draft-name]';
      const first = await visit(session, '#/recipes', name);
      await first.fill(name, 'First');
      await until(async () => (await stored(first, 'recipe-draft'))?.name === 'First', 'no draft');
      const second = await session.context.newPage();
      second.on('dialog', (dialog) => dialog.accept());
      await second.goto(`${session.origin}/#/recipes`);
      await second.fill(name, 'Second');
      await until(async () => (await stored(first, 'recipe-draft'))?.name === 'Second', 'no second draft');
      await second.evaluate(() => { localStorage.setItem('localkit:draft:word-counter', '{"input":"text"}'); location.hash = '#/settings'; });
      const remove = async (key) => {
        await second.click('[data-action="storage-info"]');
        await second.locator('.storage-row', { hasText: key }).locator('button').click();
        await until(async () => await stored(first, key) === null, `${key} is still stored`);
        await first.waitForTimeout(400);
      };
      await remove('draft:word-counter');
      assert.equal(await first.inputValue(name), 'First');
      await remove('recipe-draft');
      assert.equal(await first.inputValue(name), '', 'a deleted draft goes from every tab');
    },
  },
  {
    tool: 'toml-converter',
    name: 'the lines of an error message stay apart',
    async run({ open }) {
      const session = await open();
      await session.runTool('toml-converter', { input: 'a = 1\nb = = 2\n', mode: 'TOML to JSON' });
      // The place of the first character of every line that is not empty. innerText would count the break before a block twice.
      const [text, tops] = await session.page.locator('#result .error').evaluate((node) => {
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange(), tops = [];
        while (texts.nextNode()) for (const { index } of texts.currentNode.data.matchAll(/^.*\S/gm)) {
          range.setStart(texts.currentNode, index);
          range.setEnd(texts.currentNode, index + 1);
          tops.push(range.getBoundingClientRect().top);
        }
        return [node.textContent, tops];
      });
      assert.equal(tops.length, 4, text);
      assert.ok(tops.every((top, i) => !i || top > tops[i - 1] + 5), String(tops));
    },
  },
  {
    tool: 'data-suite',
    name: 'the offer above Data Studio says that a result becomes a new sheet',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('csv-to-json');
      await input(page).fill('name,city\nAda,London');
      await page.click('#run');
      await page.waitForSelector('#result .download-link');
      await page.selectOption('[data-send-output]', 'data-suite');
      await page.waitForSelector('.result-offer button');
      assert.match(await page.locator('.result-offer').innerText(), /is not open here yet\. Data Studio adds it as a new sheet\./);
    },
  },
  {
    tool: 'word-counter',
    name: 'screen OCR says so when the browser cannot make a picture',
    async run({ open }) {
      const session = await open({ init: () => {
        Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: async () => {
          const canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
          setInterval(() => pen.fillRect(Math.random() * 100, 0, 9, 9), 50);
          return canvas.captureStream();
        } } });
        HTMLCanvasElement.prototype.toBlob = (done) => done(null);
      } });
      const page = await session.openTool('word-counter');
      await page.click('[data-action="screen-ocr"]');
      await until(async () => /^Screen OCR failed: The browser could not save a picture of the screen\./.test(await notice(page)), 'no reason');
    },
  },
  {
    tool: 'file-inspector',
    name: 'the preview of a dropped text file reads only its start',
    async run({ open }) {
      const session = await open({ init: () => {
        window.bytesRead = 0;
        for (const name of ['text', 'arrayBuffer']) { const read = Blob.prototype[name]; Blob.prototype[name] = function () { window.bytesRead = Math.max(window.bytesRead, this.size); return read.call(this); }; }
      } });
      const page = await visit(session, '#/', '#universal-file');
      await page.evaluate(() => {
        const transfer = new DataTransfer(), field = document.querySelector('#universal-file');
        transfer.items.add(new File(['\u65e5\u672c\u8a9e\u306e\u30ed\u30b0 ' + 'line of a log\n'.repeat(3e6)], 'big.log', { type: 'text/plain' }));
        field.files = transfer.files;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await until(async () => /^"\u65e5\u672c\u8a9e/.test(await page.locator('[data-drop-preview]').textContent().catch(() => '')), 'no preview');
      assert.ok(await page.evaluate(() => window.bytesRead) < 1e6, `${await page.evaluate(() => window.bytesRead)} bytes in one piece`);
    },
  },
  {
    tool: 'word-counter',
    name: 'long names without spaces stay inside a page of 390 pixels',
    async run({ open }) {
      const row = { id: 'a', name: LONG, size: 5, time: 1, saved: true, tool: 'json-formatter' }, title = LONG.replaceAll('.', '_');
      const recipes = [{ id: 'r', title, text: 'a → b', steps: ['json-formatter'] }], ids = ['word-counter'];
      const wide = [];
      for (const [what, values, hash] of [
        ['File tray', { recent: [row] }, ''], ['Recent', { recent: [row] }, 'recent'],
        ['collection', { preferences: { collections: { [title]: ids } } }, ''], ['page of a collection', { preferences: { collections: { [title]: ids } } }, 'browse?collection=' + title],
        ['recipe', { preferences: { recipes } }, ''], ['Recipes', { preferences: { recipes } }, 'recipes'],
        ['service', { preferences: { services: [{ name: title, url: `http://${LONG}.test/` }] } }, ''], ['services in Settings', { preferences: { services: [{ name: title, url: 'http://a.test/' }] } }, 'settings'],
        ['custom tool', { 'custom-tools': [{ id: title.toLowerCase(), name: title, run: '() => 1' }] }, 'settings'], ['folder rule', { preferences: { watchRules: [{ ext: 'log', action: 'recipe:r' }], recipes } }, 'settings'],
        ['Your Files', { 'your-files': [{ id: 'a', name: LONG, size: 3, tool: 'word-counter', mime: '', time: 2, text: 'one' }] }, 'gallery'],
      ]) {
        const session = await open({ viewport: PHONE, init: store(values) });
        const page = await visit(session, '#/' + hash);
        assert.ok((await page.locator('#main').innerHTML()).includes(what === 'folder rule' ? 'data-rule-ext' : title.slice(0, 40)), what);
        const width = await page.evaluate(() => document.scrollingElement.scrollWidth);
        if (width > 390) wide.push(`${what}: ${width}`);
        await session.close();
      }
      const session = await open({ viewport: PHONE });
      const page = await visit(session, '#/', '#universal-file');
      await page.setInputFiles('#universal-file', { name: LONG, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
      await page.waitForSelector('.drop-banner');
      const width = await page.evaluate(() => document.scrollingElement.scrollWidth);
      if (width > 390) wide.push(`dropped file: ${width}`);
      assert.deepEqual(wide, []);
    },
  },
];
