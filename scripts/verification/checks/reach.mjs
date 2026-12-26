// What phones, the keyboard, voice input and contrast themes need from the app around the tools.
import assert from 'node:assert/strict';

const phone = { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } };
const store = (values) => ({ init: `if (location.protocol !== 'about:') for (const [key, value] of Object.entries(${JSON.stringify(values)})) if (!localStorage.getItem('localkit:' + key)) localStorage.setItem('localkit:' + key, JSON.stringify(value));` });
const go = async (page, hash) => { await page.evaluate((next) => { location.hash = next; }, hash); await page.waitForTimeout(250); };
const scrolled = (page) => page.evaluate(() => Math.round(scrollY));
// Ends when the page has heard of it, which takes a frame, and on a busy computer that can be long.
const scrollTo = (page, top) => page.evaluate((to) => new Promise((resolve) => { addEventListener('scroll', () => resolve(), { once: true }); window.scrollTo(0, to); }), top);
const top = (page, selector) => page.locator(selector).first().evaluate((node) => Math.round(node.getBoundingClientRect().top));
const css = (page, selector, name, pseudo) => page.locator(selector).first().evaluate((node, [name, pseudo]) => getComputedStyle(node, pseudo)[name], [name, pseudo]);
const names = (page, selector) => page.locator(selector).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? node.closest('label')?.firstChild.textContent.trim() ?? node.textContent.trim()));
const RUN = '#tool-form button[type="submit"]';

export const checks = [
  {
    tool: 'word-counter',
    name: 'on a phone, the page moves to the result of a run, but not away from what the user does meanwhile',
    async run({ open }) {
      const session = await open(phone), { page } = session;
      await session.openTool('word-counter');
      await page.fill('#tool-form textarea', 'one two three');
      assert.ok(await top(page, '.output-panel') > 700, 'the result is below the visible part');
      await page.tap(RUN);
      await page.waitForSelector('.output-panel .stats');
      await page.waitForFunction(() => document.querySelector('.output-panel').getBoundingClientRect().top < 200);
      // A run that takes a while, during which the user goes to another field.
      await session.openTool('image-resize');
      await page.evaluate(() => { const real = window.createImageBitmap; window.createImageBitmap = async (...rest) => { await new Promise((done) => setTimeout(done, 900)); return real(...rest); }; });
      await page.setInputFiles('#tool-form input[type="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
      await page.locator(RUN).scrollIntoViewIfNeeded();
      await page.tap(RUN);
      const field = page.locator('#tool-form input[type="number"]').first();
      await field.focus();
      const before = await scrolled(page);
      await page.waitForSelector('.output-panel .download-list, .output-panel .canvas-output', { state: 'attached' });
      await page.waitForTimeout(300);
      assert.ok(Math.abs(await scrolled(page) - before) < 3, 'the page stays at the field');
    },
  },
  {
    tool: 'pdf-merge',
    name: 'on a phone, a run without a file says so where it can be seen',
    async run({ open }) {
      const session = await open(phone), { page } = session;
      await session.openTool('pdf-merge');
      assert.ok(await top(page, '.output-panel') > 684, 'the result is below the visible part');
      await page.locator(RUN).scrollIntoViewIfNeeded();
      await page.tap(RUN);
      await page.waitForFunction(() => { const box = document.querySelector('.output-panel .error')?.getBoundingClientRect(); return box && box.top > 0 && box.bottom < innerHeight; });
      assert.match(await page.locator('.output-panel .error').textContent(), /Choose a PDF/);
    },
  },
  {
    tool: 'browse',
    name: 'Back returns to the same place of a list, and tools open at their top',
    async run({ open, origin }) {
      const { page } = await open(phone);
      await page.goto(`${origin}/#/browse`);
      await page.waitForSelector('#main .card-link');
      await scrollTo(page, 2675);
      await go(page, '#/tool/word-counter');
      assert.equal(await scrolled(page), 0);
      await scrollTo(page, 250);
      await go(page, '#/category/images');
      assert.equal(await scrolled(page), 0);
      await scrollTo(page, 1200);
      await page.goBack();
      await page.waitForSelector('#tool-form');
      assert.equal(await scrolled(page), 0);
      await page.goBack();
      await page.waitForFunction(() => Math.abs(scrollY - 2675) < 3);
      await page.goForward();
      await page.waitForSelector('#tool-form');
      await page.goForward();
      await page.waitForFunction(() => Math.abs(scrollY - 1200) < 3);
    },
  },
  {
    tool: 'minesweeper',
    name: 'the small board fits on a phone, and flags can be set by touch',
    async run({ open }) {
      for (const width of [390, 360]) {
        const session = await open({ ...phone, viewport: { width, height: 800 } }), { page } = session;
        await session.openTool('minesweeper');
        const [needed, shown, cell] = await page.locator('.mine-grid').evaluate((node) => [node.scrollWidth, node.clientWidth, node.querySelector('.mine-cell').getBoundingClientRect().width]);
        assert.ok(needed <= shown, `${width}: ${needed} of ${shown}`);
        assert.ok(cell >= 24, String(cell));
        await page.tap('[data-flags]');
        await page.tap('.mine-cell >> nth=3');
        assert.match(await page.locator('.mine-cell').nth(3).getAttribute('aria-label'), /flagged/);
        await page.tap('.mine-cell >> nth=3');
        await page.tap('[data-flags]');
        await page.tap('.mine-cell >> nth=3');
        assert.match(await page.locator('.mine-cell').nth(3).getAttribute('class'), /open/);
      }
    },
  },
  {
    tool: 'settings',
    name: 'the contrast theme and Windows contrast mode show switches, the chosen search result and buttons under the pointer',
    async run({ open, origin }) {
      const session = await open(store({ preferences: { theme: 'contrast' } })), { page } = session;
      await page.goto(`${origin}/#/settings`);
      const off = '[data-preference="copies"] + span';
      assert.notEqual(await css(page, off, 'backgroundColor'), await css(page, off, 'backgroundColor', '::after'));
      await page.keyboard.press('Control+k');
      await page.keyboard.type('hash');
      await page.waitForSelector('.search-item.highlight');
      assert.equal(await css(page, '.search-item.highlight', 'outlineStyle'), 'solid');
      await session.openTool('text-suite');
      for (const selector of ['.text-format-bar .icon-button', '.dock-toggle']) {
        await page.locator(selector).first().hover();
        assert.notEqual(await css(page, selector, 'backgroundColor'), await css(page, selector, 'color'), selector);
      }
      const forced = (await open({ context: { forcedColors: 'active' } })).page;
      await forced.goto(`${origin}/#/settings`);
      for (const switched of ['copies', 'drafts']) {
        const track = `[data-preference="${switched}"] + span`;
        assert.notEqual(await css(forced, track, 'backgroundColor'), await css(forced, track, 'backgroundColor', '::after'), switched);
      }
      assert.notEqual(await css(forced, '[data-preference="copies"] + span', 'backgroundColor'), await css(forced, '[data-preference="drafts"] + span', 'backgroundColor'));
    },
  },
  {
    tool: 'settings',
    name: 'the faded sidebar of focus mode comes back under the pointer and with the keyboard focus',
    async run({ open, origin }) {
      const { page } = await open(store({ preferences: { focusMode: true } }));
      await page.goto(`${origin}/#/settings`);
      await page.mouse.move(900, 500);
      assert.equal(await css(page, '.sidebar', 'opacity'), '0.12');
      await page.mouse.move(60, 300);
      assert.equal(await css(page, '.sidebar', 'opacity'), '1');
      await page.mouse.move(900, 500);
      await page.locator('.sidebar a').first().focus();
      assert.equal(await css(page, '.sidebar', 'opacity'), '1');
    },
  },
  {
    tool: 'settings',
    name: 'shortcuts of a single letter can be turned off',
    async run({ open, origin }) {
      const { page } = await open();
      await page.goto(`${origin}/#/settings`);
      const control = page.locator('[data-preference="letterKeys"]');
      const press = async (key) => { await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press(key); await page.waitForTimeout(250); };
      await control.focus();
      await page.keyboard.press('Space');
      await press('r');
      await press('?');
      assert.equal(new URL(page.url()).hash, '#/settings');
      assert.equal(await page.locator('#shortcuts-dialog[open]').count(), 0);
      await page.reload();
      assert.equal(await control.isChecked(), false, 'the choice is kept');
      await control.focus();
      await page.keyboard.press('Space');
      await press('?');
      assert.equal(await page.locator('#shortcuts-dialog[open]').count(), 1);
      await page.keyboard.press('Escape');
      await press('r');
      assert.match(new URL(page.url()).hash, /^#\/tool\//);
    },
  },
  {
    tool: 'home',
    name: 'names for programs begin with the visible label, and buttons in lists name their row',
    async run({ open, origin }) {
      const session = await open({ ...store({ 'your-files': [{ id: 'a', name: 'data.csv', tool: 'csv-studio', time: 1, size: 3 }, { id: 'b', name: 'data.json', tool: 'csv-studio', time: 1, size: 3 }], habits: { list: [{ id: 'h', name: 'Reading' }], checks: {} } }) }), { page } = session;
      await page.goto(`${origin}/#/settings`);
      assert.deepEqual(await names(page, '[data-bind-select]'), ['Listen on']);
      await go(page, '#/tool/json-formatter');
      assert.deepEqual(await names(page, '[data-send-output]'), ['Send output to']);
      await go(page, '#/recipes');
      const runs = await names(page, '[data-recipe-run], [data-recipe-load]');
      assert.equal(new Set(runs).size, runs.length, runs.join());
      assert.ok(runs.every((name) => /^(Run|Edit) ./.test(name)));
      for (const { width, height } of await page.locator('.recipe-step-actions button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()))) assert.ok(width >= 24 && height >= 24, `${width} × ${height}`);
      await session.openTool('habit-tracker');
      assert.ok((await names(page, '[data-day]')).every((name) => name.startsWith('Reading, ')));
    },
  },
  {
    tool: 'case-converter',
    name: 'the list of further tools and the QR code of a result keep a distance from the edges, and text boxes of widgets look like other fields',
    async run({ open }) {
      const session = await open(phone), { page } = session;
      await session.openTool('case-converter');
      await page.fill('#tool-form textarea', 'hello world');
      await page.tap(RUN);
      await page.waitForSelector('.output-panel .text-output');
      await page.locator('[data-action="send-to"]').first().tap();
      const gap = (inner, outer) => page.evaluate(([inner, outer]) => { const a = document.querySelector(inner).getBoundingClientRect(), b = document.querySelector(outer).getBoundingClientRect(); return Math.round(Math.min(a.left - b.left, a.top - b.top)); }, [inner, outer]);
      await page.waitForSelector('.send-panel button');
      assert.ok(await gap('.send-panel button', '.output-panel') >= 10);
      await page.locator('[data-action="qr-result"]').first().tap();
      await page.waitForSelector('#qr-result-dialog[open] img');
      assert.ok(await gap('#qr-result-dialog img', '#qr-result-dialog') >= 10);
      await session.openTool('document-suite');
      assert.equal(await css(page, '[data-sender]', 'borderRadius'), await css(page, '#tool-widget input[type="text"]', 'borderRadius'));
    },
  },
];
