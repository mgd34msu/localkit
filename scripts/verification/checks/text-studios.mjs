// Text Studio: the Find bar on phones and with the keyboard, the format buttons, the tools and results on phones, colors,
// mail addresses, files whose name says something else than text, and the width of large text boxes. Document and Social Studio:
// Undo from the keyboard, pictures that cannot be used, and quantities that can be read in two ways.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { paste } from '../browser.mjs';
import { toolCommand } from '../fixtures.mjs';
import { inWebKit } from '../other-browsers.mjs';

const editorOf = (page) => page.locator('[data-editor]');
const valueOf = (page) => editorOf(page).inputValue();
const selectionOf = (page) => editorOf(page).evaluate((node) => [node.selectionStart, node.selectionEnd]);
const select = (page, start, end = start) => editorOf(page).evaluate((node, [from, to]) => { node.focus(); node.setSelectionRange(from, to); }, [start, end]);
const says = (page, text) => page.waitForFunction((text) => document.querySelector('#tool-widget [role=status]').textContent === text, text);
const focused = (page) => page.evaluate(() => document.activeElement.getAttributeNames().find((name) => name.startsWith('data-')));
const pressIn = async (page, text, selector, [start, end] = [0, text.length]) => {
  await editorOf(page).fill(text);
  await select(page, start, end);
  await page.locator(selector).first().click();
  return valueOf(page);
};
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
// Where the shown match, the marker over it and a button are in the window. The place of the match comes from the browser.
const places = (page, button) => page.evaluate((button) => {
  const box = (node) => node && (({ top, bottom, left, width }) => ({ top, bottom, left, width }))(node.getBoundingClientRect());
  const covers = (node) => { const { left, top, width, height } = node.getBoundingClientRect(); return document.elementFromPoint(left + width / 2, top + height / 2) === node; };
  const area = document.querySelector('[data-editor]'), mark = box(document.querySelector('[data-match-mark] i'));
  const at = mark && document.caretPositionFromPoint(mark.left + 2, (mark.top + mark.bottom) / 2);
  const around = area.getBoundingClientRect(), isInside = mark && mark.top >= around.top - 1 && mark.bottom <= around.bottom + 1;
  const last = mark && document.caretPositionFromPoint(mark.left + mark.width - 2, (mark.top + mark.bottom) / 2);
  return { button: box(document.querySelector(button)), pressable: covers(document.querySelector(button)), mark, isInside, marked: at?.offsetNode === area ? [at.offset, last.offset] : null, height: innerHeight };
}, button);
const long = '# Notes\n\n' + Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\nThe paragraph ${i} has words enough to fill about two rows on a phone, so it wraps.\n`).join('\n');

const phone = (width, height) => ({
  tool: 'text-suite',
  name: `on a phone of ${width} x ${height}, Find next stays in reach while the page moves to each match`,
  async run({ open }) {
    const session = await open({ viewport: { width, height }, context: { hasTouch: true, isMobile: true } });
    const page = await session.openTool('text-suite');
    await paste(editorOf(page), long);
    await select(page, 0);
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('[data-text-tool=find]').tap();
    await page.locator('[data-find]').fill('paragraph');
    const found = Array.from(long.matchAll(/paragraph/g), (match) => match.index);
    let before = null;
    for (const [i, start] of found.slice(0, 8).entries()) {
      // A real tap that does not scroll by itself.
      const { button } = await places(page, '[data-find-next]');
      if (i) assert.ok(button.top >= 0 && button.bottom <= height, `the button is outside of the window before tap ${i + 1}: ${JSON.stringify(button)}`);
      if (i) await page.touchscreen.tap(button.left + button.width / 2, (button.top + button.bottom) / 2); else await page.locator('[data-find-next]').tap();
      await says(page, `Match ${i + 1} of ${found.length}.`);
      assert.deepEqual(await selectionOf(page), [start, start + 9]);
      const now = await places(page, '[data-find-next]');
      assert.ok(now.pressable, `the button is covered after tap ${i + 1}: ${JSON.stringify(now)}`);
      assert.ok(now.mark && now.mark.top >= 0 && now.mark.bottom <= height, `match ${i + 1} is not in the window: ${JSON.stringify(now)}`);
      assert.deepEqual(now.marked, [start, start + 9], `match ${i + 1} is covered or marked elsewhere`);
      if (i > 2) assert.ok(Math.abs(now.button.top - before) < 1, `the button moves from ${before} to ${now.button.top}`);
      before = now.button.top;
    }
    // Closing the bar gives its room back, and Find in the preview goes to the text.
    await page.locator('[data-find-close]').tap();
    assert.equal(await page.locator('[data-find-next]').isVisible(), false);
    await page.locator('[data-mode-preview]').tap();
    await page.locator('[data-text-tool=find]').tap();
    assert.equal(await page.locator('[data-find-next]').isVisible(), true);
    assert.deepEqual(errors(session), []);
  },
});

// Undo and Redo with Enter: the button keeps the focus when nothing is left, says so, and is disabled after leaving it.
const undoKeepsFocus = (tool, field, plainHttp) => ({
  tool,
  name: 'Undo and Redo keep the focus when nothing is left to undo or redo',
  async run({ open }) {
    const session = await open({ viewport: { width: 1280, height: 900 }, plainHttp });
    const page = await session.openTool(tool);
    const input = page.locator(field), before = await input.inputValue();
    await input.fill('Changed');
    await input.press('Tab');
    const state = () => page.evaluate(() => ({ focus: document.activeElement.textContent, enabled: ['undo', 'redo'].map((name) => { const button = document.querySelector(`[data-${name}-btn]`); return !button.disabled && !button.hasAttribute('aria-disabled'); }) }));
    await page.waitForFunction(() => !document.querySelector('[data-undo-btn]').disabled);
    const said = [];
    for (const [name, value, enabled] of [['Undo', before, [false, true]], ['Redo', 'Changed', [true, false]]]) {
      await page.locator(`[data-${name.toLowerCase()}-btn]`).focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(([field, value]) => document.querySelector(field).value === value, [field, value]);
      assert.deepEqual(await state(), { focus: name, enabled });
      const opacity = () => page.evaluate(() => Number(getComputedStyle(document.activeElement).opacity));
      assert.ok(await opacity() < 0.7, 'the button looks as if it could be used');
      await page.keyboard.press('Enter');
      said.push(await page.locator('#tool-widget [role=status]').first().textContent());
      assert.deepEqual([await input.inputValue(), await state()], [value, { focus: name, enabled }]);
    }
    assert.deepEqual(said, ['Nothing to undo.', 'Nothing to redo.']);
    await input.focus();
    assert.deepEqual(await page.evaluate(() => ['undo', 'redo'].map((name) => { const button = document.querySelector(`[data-${name}-btn]`); return [button.disabled, button.hasAttribute('aria-disabled')]; })), [[false, false], [true, false]]);
    assert.deepEqual(errors(session), []);
  },
});

// Document Studio, from the keyboard as well.
const DOCUMENT_STATUS = '#tool-widget .document-studio > [role=status]';
const documentSays = (page, pattern) => page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent || ''), [DOCUMENT_STATUS, pattern.source])
  .catch(async () => assert.fail(`The status line says "${await page.textContent(DOCUMENT_STATUS)}" instead of ${pattern}`));
const typeInto = async (page, selector, text) => { await page.click(selector); await page.keyboard.press('Control+a'); await page.keyboard.type(text); await page.keyboard.press('Tab'); };
const generate = async (page) => {
  await page.locator(DOCUMENT_STATUS).evaluate((node) => { node.textContent = ''; });
  await page.click('[data-generate]');
  await documentSays(page, /^(Generated|Could not)/);
  return page.textContent(DOCUMENT_STATUS);
};
const chosen = (page) => page.locator('[data-logo-image]').evaluate((input) => [...input.files].map((file) => file.name).join());
const upload = (name, content, mimeType) => ({ name, mimeType, buffer: Buffer.from(content) });

export const checks = [
  {
    tool: 'text-suite',
    name: 'Emails lists an address from JSON as it is read, and once',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite');
      await page.locator('[data-text-tool=analyze]').click();
      await editorOf(page).fill('{"a":"j\\u00fcrgen@x.com"} jürgen@x.com, bob@example.org');
      await page.locator('[data-extract=emails]').click();
      assert.equal(await page.locator('[data-extract-out]').textContent(), 'jürgen@x.com\nbob@example.org');
    },
  },
  {
    tool: 'text-suite',
    name: 'a go.mod file that is dropped opens, although its type is that of a sound, and a film with that ending does not',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('text-suite');
      const drop = (name, content, type) => editorOf(page).evaluate((node, [name, content, type]) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([Uint8Array.from(content)], name, { type }));
        node.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      }, [name, [...Buffer.from(content)], type]);
      await drop('go.mod', 'module example.com/app\n', 'audio/x-mod');
      await says(page, 'Loaded go.mod.');
      assert.equal(await valueOf(page), 'module example.com/app\n');
      await drop('clip.mod', [0, 0, 1, 0xba, ...Array(3000).fill(7)], 'audio/x-mod');
      await says(page, 'clip.mod holds a film or sound and no text.');
      assert.equal(await valueOf(page), 'module example.com/app\n');
      await drop('go.sum', 'example.com/x v1.0.0 h1:abc=\n', '');
      await says(page, 'Loaded go.sum.');
    },
  },
  {
    tool: 'text-suite',
    name: 'a picture under the name of a text file is not opened as text, and one under the name of a drawing is a stamp all the same',
    async run({ open }) {
      const session = await open({ plainHttp: true }), choose = (page, field, name, format) => page.locator(`#tool-widget ${field}`).setInputFiles({ name, mimeType: '', buffer: execFileSync('magick', ['-size', '60x30', 'xc:#c01010', format + ':-']) });
      let page = await session.openTool('text-suite');
      await editorOf(page).fill('My text');
      await choose(page, '[data-open]', 'photo.txt', 'png');
      await says(page, 'photo.txt is not a text file.');
      assert.equal(await valueOf(page), 'My text');
      page = await session.openTool('m3u-player');
      await choose(page, 'input[accept*=m3u]', 'photo.m3u', 'jpg');
      await says(page, 'photo.m3u is not a text file.');
      assert.equal(await page.locator('.playlist li').count(), 0);
      for (const tool of ['sql-playground', 'duckdb-explorer']) for (const name of ['photo.csv', 'photo.json']) assert.match((await session.runTool(tool, { files: { name, mimeType: '', buffer: execFileSync('magick', ['-size', '60x30', 'xc:#c01010', 'png:-']) } })).error, new RegExp(`${name.replace('.', '\\.')} is not a text file\\.$`), tool);
      page = await session.openTool('pdf-suite');
      for (const format of ['png', 'gif', 'webp']) {
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
        await choose(page, '[data-stamp-file]', `${format}.svg`, format);
        await page.waitForFunction(() => /ready|could not/.test(document.querySelector('#tool-widget [role=status]').textContent));
        assert.match(await page.locator('#tool-widget [role=status]').first().textContent(), /^Stamp image ready/, format);
      }
    },
  },
  {
    tool: 'document-suite',
    name: 'a picture whose reader could not be loaded once goes into the PDF at the next try',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // WebKit would take the reader from its cache at the next visit, where it cannot be held back. Its tab keeps one more of its own.
      if (inWebKit) await session.page.route(/assets\/UTIF.*\.js/, async (route) => { const response = await route.fetch(); await route.fulfill({ response, headers: { ...response.headers(), 'cache-control': 'no-store' } }); });
      const before = await session.openTool('document-suite');
      await before.locator('[data-logo-image]').setInputFiles(upload('l.tif', toolCommand('magick', ['-size', '60x20', 'xc:red', 'tif:-']), 'image/tiff'));
      await documentSays(before, /is the logo/);
      await before.waitForFunction(() => (localStorage.getItem('localkit:autosave-document') || '').includes('l.tif'));
      const page = await session.context.newPage();
      await before.close();
      await page.goto(session.origin + '/#/tool/document-suite');
      await documentSays(page, /^Restored/);
      await page.waitForFunction(() => document.querySelector('[data-logo-image]').files.length === 1);
      await page.route(/assets\/UTIF.*\.js/, (route) => route.abort());
      assert.match(await generate(page), /^Could not generate: The logo l\.tif cannot be used\..*could not be loaded/);
      await page.unroute(/assets\/UTIF.*\.js/);
      assert.match(await generate(page), /^Generated/);
    },
  },
  {
    tool: 'document-suite',
    name: 'a picture that cannot be used is in no undo step, and what was typed while it was opened keeps its own',
    async run({ open }) {
      const session = await open({ plainHttp: true, init: () => {
        // Large photos take that long.
        const own = window.createImageBitmap;
        window.createImageBitmap = async (...given) => { if (window.held) await window.held; return own.apply(window, given); };
      } });
      const page = await session.openTool('document-suite');
      const logo = page.locator('[data-logo-image]'), title = () => page.inputValue('[data-doc-title]');
      const canRedo = () => page.locator('[data-redo-btn]').evaluate((button) => !button.disabled && !button.hasAttribute('aria-disabled'));
      const hold = () => page.evaluate(() => { window.held = new Promise((done) => { window.letGo = () => { window.held = null; done(); }; }); });
      const broken = upload('broken.bmp', 'BM' + 'x'.repeat(300), 'image/bmp');
      await logo.setInputFiles(upload('l.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="20"><rect width="60" height="20" fill="red"/></svg>', 'image/svg+xml'));
      await documentSays(page, /^l\.svg is the logo/);
      await typeInto(page, '[data-doc-title]', 'First');
      await hold();
      await logo.setInputFiles(broken);
      await documentSays(page, /^Opening broken/);
      await typeInto(page, '[data-doc-title]', 'Typed meanwhile');
      await page.evaluate(() => window.letGo());
      await documentSays(page, /^broken\.bmp cannot be the logo\. .* The logo is still l\.svg\.$/);
      assert.deepEqual([await title(), await chosen(page)], ['Typed meanwhile', 'l.svg']);
      await page.click('[data-undo-btn]');
      assert.deepEqual([await page.textContent(DOCUMENT_STATUS), await title(), await chosen(page)], ['Undo: Edit document', 'First', 'l.svg']);
      assert.match(await generate(page), /^Generated/);
      await page.click('[data-undo-btn]');
      assert.deepEqual([await title(), await chosen(page)], ['', 'l.svg']);
      await page.click('[data-redo-btn]');
      await page.click('[data-redo-btn]');
      assert.deepEqual([await title(), await chosen(page)], ['Typed meanwhile', 'l.svg']);
      // Undone before the answer comes, Redo does not bring it back either.
      await hold();
      await logo.setInputFiles(broken);
      await documentSays(page, /^Opening broken/);
      await page.click('[data-undo-btn]');
      assert.equal(await canRedo(), true);
      await page.evaluate(() => window.letGo());
      while (await canRedo()) await page.waitForTimeout(50);
      assert.deepEqual([await title(), await chosen(page)], ['Typed meanwhile', 'l.svg']);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'document-suite',
    name: 'the row of a packing slip says how a quantity was read that can be read in two ways',
    async run({ open }) {
      const page = await (await open({ plainHttp: true, viewport: { width: 390, height: 844 } })).openTool('document-suite');
      await page.selectOption('[data-template]', 'packing-slip');
      const row = async (quantity) => { await typeInto(page, '[data-item-qty="0"]', quantity); return (await page.locator('[data-item-row="0"] > span:not(.item-btns)').allInnerTexts()).join(' ').replace(/\s+/g, ' '); };
      assert.equal(await row('1.500'), '— — Read as 1.5');
      assert.equal(await row('15'), '— —');
      assert.equal(await page.textContent('[data-totals]'), '1 line to pack');
      await page.selectOption('[data-template]', 'invoice');
      await typeInto(page, '[data-item-qty="0"]', '1.500');
      assert.equal(await page.innerText('[data-item-reading]'), '1.5 × $25.00');
    },
  },
  {
    tool: 'social-suite',
    name: 'each press of a key on a slider is one undo step, also when the browser does not report the change back to an earlier value, as Firefox',
    async run({ open }) {
      const page = await (await open({ init: () => {
        const told = new WeakMap();
        addEventListener('change', (event) => { const { target } = event; if (told.get(target) === target.value) event.stopImmediatePropagation(); told.set(target, target.value); }, true);
      } })).openTool('social-suite');
      await page.focus('[data-vignette]');
      const seen = [], press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); seen.push(await page.inputValue('[data-vignette]')); };
      await press('ArrowRight', 'ArrowRight', 'ArrowRight');
      await press('Control+z');
      await press('ArrowRight', 'ArrowRight', 'ArrowRight');
      for (let i = 0; i < 5; i++) await press('Control+z');
      assert.deepEqual(seen, ['3', '2', '5', '4', '3', '2', '1', '0']);
    },
  },
  undoKeepsFocus('document-suite', '[data-identifier]', false),
  undoKeepsFocus('social-suite', '[data-caption]', true),
  {
    tool: 'text-suite',
    name: 'Hex colors lists no characters written as numbers and no ends of addresses, and each color once',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite');
      await page.locator('[data-text-tool=analyze]').click();
      const colors = async (text) => { await editorOf(page).fill(text); await page.locator('[data-extract=colors]').click(); return page.locator('[data-extract-out]').textContent(); };
      assert.equal(await colors('A well-known state-of-the-art thing. See page.html#add &#8217; #fff #FFF'), '#fff');
      await says(page, '1 result.');
      assert.equal(await colors('https://a.org/x#abc and #D3F578, a{border:1px solid#ccc} #d3f578 #0008'), '#D3F578\n#ccc\n#0008');
      assert.equal(await colors('&#8217; page.html#add'), 'Nothing found.');
    },
  },
  {
    tool: 'text-suite',
    name: 'on a phone, Transform and Analyze show their settings, and a result comes into view',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
      const page = await session.openTool('text-suite');
      await editorOf(page).fill('#abc\n' + '#def '.repeat(30));
      // Whether a button or the first line of the result can be seen, with nothing over it.
      const shown = (selector) => page.evaluate((selector) => {
        const node = document.querySelector(selector), { left, top, bottom } = node.getBoundingClientRect(), y = Math.min(top + 14, (top + bottom) / 2);
        return y > 0 && y < innerHeight && node.contains(document.elementFromPoint(left + 14, y));
      }, selector);
      for (const [name, button] of [['transform', '[data-quick-transforms] button'], ['analyze', '[data-extract=urls]']]) {
        await page.evaluate(() => scrollTo(0, 0));
        assert.equal(await shown(button), false);
        await page.locator(`[data-text-tool=${name}]`).tap();
        assert.equal(await shown(button), true, `${name}: the settings are out of view`);
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate((button) => document.activeElement === document.querySelector(button), button), true, 'Tab does not go to the settings');
      }
      // From the menu at the top too, and out of a panel that was folded.
      await page.locator('.editor-group:has([data-extract-out]) [data-dock-toggle]').tap();
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('[data-menu=Analyze]').tap();
      await page.locator('[data-menu-action="ex:colors"]').tap();
      assert.equal(await page.locator('[data-extract-out]').textContent(), '#abc\n#def');
      assert.equal(await shown('[data-extract-out]'), true, 'the result is out of view');
      // Write needs no settings, so the page stays.
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('[data-text-tool=select]').tap();
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert.deepEqual(errors(session), []);
    },
  },
  ...[[1440, 900], [1280, 640]].map(([width, height]) => ({
    tool: 'text-suite',
    name: `in a window of ${width} x ${height} the result of Analyze comes into view, and stays where it is when it can be seen`,
    async run({ open }) {
      const page = await (await open({ viewport: { width, height } })).openTool('text-suite');
      await editorOf(page).fill('#abc and #def');
      const top = () => page.locator('[data-extract-out]').evaluate((node) => node.getBoundingClientRect().top);
      for (const press of [
        async () => { await page.locator('[data-text-tool=analyze]').click(); await page.locator('[data-extract=colors]').click(); },
        async () => { await page.locator('[data-menu=Analyze]').click(); await page.locator('[data-menu-action="ex:colors"]').click(); },
      ]) {
        await page.evaluate(() => scrollTo(0, 0));
        assert.ok(await top() > height, 'the result is in view from the start');
        await press();
        assert.equal(await page.locator('[data-extract-out]').textContent(), '#abc\n#def');
        assert.ok(await top() > 0 && await top() < height - 40, `the result begins at ${await top()} of ${height}`);
        const before = await page.evaluate(() => scrollY);
        await page.locator('[data-extract=numbers]').click();
        // WebKit rounds this number up or down.
        const after = await page.evaluate(() => scrollY);
        assert.ok(Math.abs(after - before) <= 1, `${after} instead of ${before}`);
      }
    },
  })),
  {
    tool: 'text-suite',
    name: 'Find unfolds its panel, so that nothing is typed into the text',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 1280, height: 800 } })).openTool('text-suite');
      const text = 'An important paragraph.\nMore text.', panel = page.locator('.editor-group:has([data-opt-text])');
      await editorOf(page).fill(text);
      for (const find of [
        () => page.keyboard.press('Control+f'),
        () => page.locator('[data-text-tool=find]').click(),
        async () => { await page.locator('[data-menu=Edit]').click(); await page.locator('[data-menu-action=find-next]').click(); },
      ]) {
        if (await page.locator('[data-find]').isVisible()) await page.locator('[data-find]').fill('');
        await panel.locator('[data-dock-toggle]').click();
        assert.equal(await page.locator('[data-find]').isVisible(), false);
        await select(page, 0, 23);
        await find();
        assert.equal(await page.locator('[data-find]').isVisible(), true);
        assert.equal(await focused(page), 'data-find');
        await page.keyboard.type('text');
        assert.deepEqual([await valueOf(page), await page.locator('[data-find]').inputValue()], [text, 'text']);
      }
    },
  },
  {
    tool: 'text-suite',
    name: 'Bold and the list buttons leave code, tables, rules and underlined headings whole',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      const shown = async (count, selector) => {
        await page.locator('[data-mode-preview]').click();
        await page.waitForFunction(([count, selector]) => document.querySelectorAll('[data-preview-view] ' + selector).length === count, [count, selector]);
        const html = await page.locator('[data-preview-view]').evaluate((node) => [...node.querySelectorAll('pre, hr, table, h1')].map((item) => item.localName + ' ' + item.textContent.trim().replace(/\s+/g, ' ')).join('|'));
        await page.locator('[data-mode-edit]').click();
        return html;
      };
      const text = 'intro\n\n```js\nlet a;\n\nlet b;\n```\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nSteps\n=====\n\nend';
      await editorOf(page).fill(text);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+b');
      assert.equal(await valueOf(page), text.replace('intro', '**intro**').replace('Steps', '**Steps**').replace('end', '**end**'));
      assert.equal(await shown(3, 'strong'), 'pre let a; let b;|hr |table a b 1 2|h1 Steps');
      // A second format of the same selection stands around the first.
      await editorOf(page).fill('one\n\n- two');
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+b');
      await page.locator('[data-format=strike]').first().click();
      assert.equal(await valueOf(page), '~~**one**~~\n\n- ~~**two**~~');
      await shown(2, 'del > strong');
      assert.equal(await pressIn(page, '- a\n  ```py\n  # note\n  if x:\n      y\n  ```\n- b', '[data-format-line=ol]'), '1. a\n   ```py\n   # note\n   if x:\n       y\n   ```\n2. b');
      await shown(1, 'ol pre');
      assert.equal(await pressIn(page, '> - a\n>   - b\n> - c', '[data-format-line=ol]'), '1. a\n   1. b\n2. c');
      await shown(1, 'ol ol');
      // Only the line above a nested point.
      assert.equal(await pressIn(page, '- a\n  - b\n- c', '[data-format-line=ol]', [1, 1]), '1. a\n   - b\n- c');
      assert.deepEqual(await selectionOf(page), [0, 4]);
      assert.equal(await pressIn(page, '```\n# x\n```', '[data-format-line=ul]', [5, 5]), '```\n# x\n```');
      assert.match(await page.locator('#tool-widget [role=status]').first().textContent(), /^Not changed: only code/);
      assert.deepEqual(errors(session), []);
    },
  },
  phone(390, 844),
  phone(844, 390),
  {
    tool: 'text-suite',
    name: 'the Find bar moves with the width of the window and keeps the focus and what was typed',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 1280, height: 800 } })).openTool('text-suite');
      const inPanel = () => page.locator('.text-side [data-find]').count();
      await page.keyboard.press('Control+f');
      await page.keyboard.type('word');
      assert.equal(await inPanel(), 1);
      for (const [width, wanted] of [[900, 0], [1280, 1]]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForFunction((wanted) => document.querySelectorAll('.text-side [data-find]').length === wanted, wanted);
        assert.equal(await page.locator('[data-find]').inputValue(), 'word');
        assert.equal(await focused(page), 'data-find');
      }
      assert.equal(await page.locator('[data-find-close]').isVisible(), false);
    },
  },
  {
    tool: 'text-suite',
    name: 'Enter in the Find field goes from match to match, and in the Replace field it replaces one',
    async run({ open }) {
      const session = await open({ viewport: { width: 1280, height: 800 } });
      const page = await session.openTool('text-suite');
      await editorOf(page).fill('foo bar foo\n' + 'line\n'.repeat(200) + 'Foo');
      await select(page, 0);
      await page.keyboard.press('Control+f');
      await page.keyboard.type('foo');
      assert.ok((await places(page, '[data-replace-all]')).pressable, 'the buttons of the Find panel are out of view');
      for (const [i, start] of [0, 8, 1012, 0, 8].entries()) {
        await page.keyboard.press('Enter');
        await says(page, `Match ${i % 3 + 1} of 3.`);
        assert.deepEqual(await selectionOf(page), [start, start + 3]);
        assert.equal(await focused(page), 'data-find');
        // caretPositionFromPoint() of WebKit names wrong characters in a text box. There the marker has to be in the box.
        const { marked, mark, isInside } = await places(page, '[data-find-next]');
        if (inWebKit) assert.ok(mark.width > 5 && isInside, `match ${i + 1} is not marked`);
        else assert.deepEqual(marked, [start, start + 3], `match ${i + 1} is not marked`);
      }
      // The marker goes as soon as it is not true any more.
      await page.keyboard.type('x');
      assert.equal(await page.locator('[data-match-mark] i').count(), 0);
      await page.keyboard.press('Enter');
      await says(page, 'Not found: foox');
      await page.keyboard.press('Backspace');
      await select(page, 0);
      await page.locator('[data-replace]').focus();
      await page.keyboard.type('new');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      assert.match(await valueOf(page), /^new bar new\nline\n[^]*Foo$/);
      await says(page, 'Replaced 1 occurrence, 1 match left.');
      // With the button the focus goes into the text, where typing takes the place of the match.
      await page.locator('[data-find-next]').click();
      assert.equal(await focused(page), 'data-editor');
      assert.equal(await page.locator('[data-match-mark] i').count(), 0);
      await page.keyboard.type('end');
      assert.match(await valueOf(page), /line\nend$/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'text-suite',
    name: 'Bullet and Numbered list exchange the marks and keep nested points nested',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite');
      // Each point with the kind of its list and the point above it, as the preview shows them.
      const preview = async (wanted) => {
        await page.locator('[data-mode-preview]').click();
        await page.waitForFunction((wanted) => [...document.querySelectorAll('[data-preview-view] li')].map((item) => item.closest('ul, ol').tagName + ' ' + item.firstChild.textContent.trim() + (item.parentElement.closest('li')?.firstChild.textContent.trim() || '')).join() === wanted, wanted);
        await page.locator('[data-mode-edit]').click();
      };
      assert.equal(await pressIn(page, '1. a\n2. b\n- c\n  - d', '[data-format-line=ul]'), '- a\n- b\n- c\n  - d');
      await preview('UL a,UL b,UL c,UL dc');
      assert.equal(await pressIn(page, '- a\n  - b\n- c', '[data-format-line=ol]'), '1. a\n   1. b\n2. c');
      await preview('OL a,OL ba,OL c');
      await page.keyboard.press('Control+z');
      assert.equal(await valueOf(page), '- a\n  - b\n- c');
    },
  },
  {
    tool: 'text-suite',
    name: 'Bold leaves a selected space outside, and two paragraphs get marks of their own',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite');
      await editorOf(page).fill('This word is bold');
      await select(page, 5, 10);
      await page.keyboard.press('Control+b');
      assert.equal(await valueOf(page), 'This **word** is bold');
      assert.deepEqual(await selectionOf(page), [7, 11]);
      await editorOf(page).fill('para one\n\npara two');
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+i');
      assert.equal(await valueOf(page), '*para one*\n\n*para two*');
      await page.locator('[data-mode-preview]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-preview-view] p > em').length === 2);
    },
  },
  {
    tool: 'social-suite',
    name: 'the panel tools of Social Studio show their panel with its title',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 1280, height: 900 } })).openTool('social-suite');
      for (const name of ['background', 'design']) {
        await page.locator(`[data-social-tool=${name}]`).click();
        await page.waitForFunction((name) => {
          const title = document.querySelector(`[data-opt-social=${name}]`).closest('.dock-panel').querySelector('.dock-title').getBoundingClientRect();
          const area = document.querySelector('.social-inspector').getBoundingClientRect();
          return title.top >= area.top && title.top < area.top + 40;
        }, name);
      }
    },
  },
  {
    tool: 'document-suite',
    name: 'the switches of the New document dialog in Document Studio stand 8 pixels apart',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 1280, height: 900 } })).openTool('document-suite');
      await page.locator('[data-menu-action=create]').evaluate((node) => node.click());
      const rows = await page.locator('[data-create-dialog] label.switch').evaluateAll((all) => all.map((node) => node.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
      assert.equal(rows.length, 3);
      for (let i = 1; i < 3; i++) assert.ok(rows[i].top - rows[i - 1].bottom >= 7.9, JSON.stringify(rows));
    },
  },
  ...[['text-suite', 'Blank'], ['document-suite', 'Custom']].map(([tool, second]) => ({
    tool,
    name: 'the tabs of the New dialog say which one is chosen',
    async run({ open }) {
      const page = await (await open()).openTool(tool);
      await page.locator('[data-create-open]').first().evaluate((node) => node.click());
      const chosen = () => page.getByRole('tab', { selected: true }).allTextContents();
      const shown = () => page.locator('[data-create-presets]').isVisible();
      assert.deepEqual([await chosen(), await shown()], [['Templates'], true]);
      await page.getByRole('tab', { name: second, exact: true }).click();
      assert.deepEqual([await chosen(), await shown()], [[second], false]);
      await page.getByRole('tab', { name: 'Templates', exact: true }).click();
      assert.deepEqual([await chosen(), await shown()], [['Templates'], true]);
      assert.equal(await page.locator('[role=tab][aria-pressed]').count(), 0, 'a tab cannot be pressed');
    },
  })),
  {
    tool: 'text-suite',
    name: 'the rows of the Find bar stand 8 pixels apart or more in windows of every width',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 768, height: 844 } })).openTool('text-suite');
      await editorOf(page).fill('some words');
      await page.locator('[data-text-tool=find]').click();
      await page.locator('[data-find]').fill('word');
      for (const width of [768, 600, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const rows = await page.locator('.find-above').evaluate((bar) => {
          const all = [...bar.querySelectorAll('input[type=text], .switch, .button, [data-find-count]')].map((node) => node.getBoundingClientRect()).filter((box) => box.height).sort((a, b) => a.top - b.top), rows = [];
          for (const { top, bottom } of all) { const row = rows.at(-1); if (row && top < row.bottom) row.bottom = Math.max(row.bottom, bottom); else rows.push({ top, bottom }); }
          return rows;
        });
        assert.ok(rows.length > 1, `one row at ${width}`);
        for (let i = 1; i < rows.length; i++) assert.ok(rows[i].top - rows[i - 1].bottom >= 7.9, `${width}: ${JSON.stringify(rows)}`);
      }
    },
  },
  {
    tool: 'document-suite',
    name: 'Title and Number of Document Studio have room for what is usually typed, and Title takes the whole row of a phone',
    async run({ open }) {
      const page = await (await open({ viewport: { width: 1280, height: 844 } })).openTool('document-suite');
      const title = page.locator('[data-doc-title]'), number = page.locator('[data-identifier]');
      // The width of the hint cannot be read from the field, so the same words are typed.
      const hint = await title.getAttribute('placeholder');
      const fits = async (field, text) => { await field.fill(text); return field.evaluate((node) => node.scrollWidth <= node.clientWidth); };
      for (const width of [1440, 1280, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        for (const text of [hint, 'Invoice for the garden house']) assert.ok(await fits(title, text), `${text} at ${width}`);
        assert.ok(await fits(number, 'INV-2026-0001'), `the number at ${width}`);
        const free = await title.evaluate((node) => { const row = node.closest('.widget-controls'); return row.clientWidth - node.offsetWidth; });
        if (width < 700) assert.equal(free, 0, `room beside Title at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the page is wider than ${width}`);
      }
    },
  },
  {
    tool: 'secure-notes',
    name: 'fields for words and passwords in a row of controls have more room than fields for numbers',
    async run({ open }) {
      const page = await (await open()).openTool('secure-notes');
      const field = page.locator('[data-pass]');
      await field.waitFor();
      assert.equal(await field.evaluate((node) => node.offsetWidth), 180);
      const widths = await page.evaluate(() => {
        const row = Object.assign(document.createElement('div'), { className: 'widget-controls' });
        row.innerHTML = '<label>A <input></label>' + ['text', 'password', 'search', 'email', 'url', 'tel', 'number', 'text" inputmode="decimal', 'text" inputmode="numeric'].map((type) => `<label>A <input type="${type}"></label>`).join('');
        document.querySelector('#tool-widget').append(row);
        return [...row.querySelectorAll('input')].map((node) => node.offsetWidth);
      });
      assert.deepEqual(widths, [180, 180, 180, 180, 180, 180, 180, 110, 110, 110]);
    },
  },
  ...[1280, 390].map((width) => ({
    tool: 'text-suite',
    name: `the text boxes of Diff and Text Snippets take the whole width of ${width} pixels and look like the others`,
    async run({ open }) {
      const session = await open({ viewport: { width, height: 844 } });
      const look = (page, selector) => page.locator(selector).first().evaluate((node) => {
        const own = getComputedStyle(node), probe = document.createElement('i'), panel = node.parentElement.closest('div'), padding = getComputedStyle(panel);
        probe.style.background = 'var(--bg)';
        node.after(probe);
        const page = getComputedStyle(probe).backgroundColor;
        probe.remove();
        const label = node.previousSibling?.nodeType === 3 ? document.createRange() : null;
        label?.selectNode(node.previousSibling);
        return { missing: panel.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight) - node.offsetWidth, plain: own.backgroundColor === page, above: !label || label.getBoundingClientRect().bottom <= node.getBoundingClientRect().top + 1 };
      });
      const page = await session.openTool('text-suite');
      await page.locator('[data-mode-diff]').click();
      const whole = { missing: 0, plain: true, above: true };
      assert.deepEqual(await look(page, '[data-diff-other]'), whole);
      assert.deepEqual(await look(await session.openTool('snippets'), '[data-body]'), whole);
    },
  })),
];
