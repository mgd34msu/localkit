// What a screen reader is given to say: the outcome of a run, the title of a new page, the menus of the Studios, and one name
// for each button. NVDA and VoiceOver have read these pages themselves for version 1.2.1.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { engine } from '../other-browsers.mjs';
import { settled, wavFile } from './autosave.mjs';
import { create, open as openStudio, PASSWORD } from './limits-vault.mjs';

// Notes from the start of the page on what the lines for spoken words say: `heard` the results, `messages` the short messages.
// A screen reader reads out only a line that was there before, and most of them no words that the same line has just said.
const listener = () => {
  Object.assign(window, { heard: [], messages: [], silent: [] });
  const last = new WeakMap(), there = new WeakSet(); // `last` holds the line of each pair that spoke last, and its words
  const start = () => {
    if (!document.body) { setTimeout(start, 5); return; }
    setInterval(() => { for (const line of document.querySelectorAll('[data-says] > p')) there.add(line); }, 5);
    new MutationObserver((records) => {
      for (const line of new Set(records.map(({ target }) => target).filter((node) => node.matches?.('[data-says] > p')))) {
        const words = line.textContent;
        if (!words) continue;
        window[line.parentElement.dataset.says === 'result' ? 'heard' : 'messages'].push(words);
        const before = last.get(line.parentElement);
        if (!there.has(line) || before?.line === line && before.words === words) window.silent.push(words);
        last.set(line.parentElement, { line, words });
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
  start();
};
const init = `(${listener})();`;
const heard = (page) => page.evaluate(() => window.heard.splice(0));
const messages = (page) => page.evaluate(() => window.messages.splice(0));
// Waits for one more message and returns all of them.
async function hearMessage(page) {
  await page.waitForFunction(() => window.messages.length, null, { timeout: 60000 });
  return messages(page);
}
// Waits for words and returns all of them.
async function hear(page) {
  await page.waitForFunction(() => window.heard.length, null, { timeout: 60000 });
  return heard(page);
}
const field = (page, name, at = 0) => page.locator('#tool-form').nth(at).locator(`[name="${name}"]`);
const shows = (page, text, at = 0) => page.waitForFunction(([wanted, index]) => document.querySelectorAll('.result')[index]?.innerText.replace(/\s+/g, ' ').includes(wanted), [text, at], { timeout: 60000 });
// Opens a tool whose timers go on only with page.clock.runFor(), so that a busy computer makes no pause while typing.
async function openStill(session, hash) {
  await session.page.clock.install({ time: new Date('2026-03-01T10:00:00Z') });
  const page = await session.openTool(hash);
  await page.clock.pauseAt(new Date('2026-03-01T10:30:00Z'));
  return page;
}
const pdf = async (count) => {
  const document = await PDFDocument.create();
  for (let i = 0; i < count; i++) document.addPage([300, 200]);
  return { name: 'pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) };
};
// In Firefox the focus comes to new rows a moment after them, see showRows().
const arrived = (page) => (engine === 'firefox' ? page.waitForFunction(() => document.activeElement !== document.body, null, { timeout: 2000 }).catch(() => {}) : null);
// What has the focus: the first data attribute or the name of the element, and whether it says that it cannot be used.
const focused = async (page) => {
  await arrived(page);
  return page.evaluate(() => {
    const node = document.activeElement;
    return [Object.keys(node.dataset)[0] ?? node.localName, node.getAttribute('aria-disabled') === 'true'];
  });
};
const says = (page, words) => page.waitForFunction((words) => document.querySelector('#tool-widget [role=status]').textContent.startsWith(words), words, { timeout: 60000 });
// Presses a button with the keyboard.
const enter = async (page, selector) => { await page.locator(selector).first().focus(); await page.keyboard.press('Enter'); };
const STUDIOS = ['image-editor', 'pdf-suite', 'data-suite', 'document-suite', 'video-suite', 'audio-suite', 'vector-suite', 'vault-suite', 'text-suite', 'social-suite', 'gif-editor'];

export const checks = [
  {
    tool: 'word-counter',
    name: 'the outcome of a run is said in a few words: figures, a short text, or how much there is',
    async run({ open }) {
      const session = await open({ init, plainHttp: true });
      for (const [id, input, words] of [
        ['word-counter', 'one two three', 'Result: Words 3, Characters 13, Sentences 1, Reading time 1 min.'],
        ['uppercase', 'alpha beta', 'Result: ALPHA BETA.'],
        ['csv-to-json', 'a,b\n1,2', 'Result: Text with 6 lines. File data.json, 38 B.'],
      ]) {
        const page = await session.openTool(id);
        await field(page, 'input').fill(input);
        await page.locator('#run').click();
        assert.deepEqual((await hear(page)).at(-1), words, id);
        assert.equal(await page.locator('#result').evaluate((node) => Boolean(node.closest('[aria-live], [role="status"]') || node.querySelector('[aria-live="polite"], [role="alert"]'))), false, `${id}: the result itself is not read out as well`);
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'while someone types, nothing is said, and after a pause the last result once',
    async run({ open }) {
      const page = await openStill(await open({ init }), 'word-counter');
      const box = field(page, 'input');
      await box.focus();
      for (const [letters, words] of [['one', 1], [' two', 2], [' three', 3]]) {
        await page.keyboard.type(letters);
        await page.clock.runFor(200);
        await shows(page, `Words ${words}`);
      }
      assert.deepEqual(await heard(page), []);
      await page.clock.runFor(1300);
      assert.deepEqual(await heard(page), ['Result: Words 3, Characters 13, Sentences 1, Reading time 1 min.']);
      await page.clock.runFor(20000);
      assert.deepEqual(await heard(page), [], 'and not again');
    },
  },
  {
    tool: 'word-counter',
    name: 'a result that comes with the page itself is not said, and the page is named by its title',
    async run({ open }) {
      const session = await open({ init });
      await session.openTool('word-counter');
      await field(session.page, 'input').fill('one two');
      await shows(session.page, 'Words 2');
      await session.page.waitForFunction(() => Object.keys(localStorage).some((key) => key.includes('draft')));
      const page = await openStill(session, 'word-counter');
      await shows(page, 'Words 2');
      await page.clock.runFor(10000);
      assert.deepEqual(await heard(page), []);
    },
  },
  {
    tool: 'uppercase',
    name: 'of a chain of tools, the last one says its result',
    async run({ open }) {
      const page = await openStill(await open({ init }), 'uppercase?chain=lowercase,word-counter');
      await field(page, 'input').fill('Alpha beta gamma');
      await page.clock.runFor(200);
      await shows(page, 'Words 3', 2);
      await page.clock.runFor(1300);
      assert.deepEqual(await heard(page), ['Word Counter. Result: Words 3, Characters 16, Sentences 1, Reading time 1 min.']);
    },
  },
  {
    tool: 'json-formatter',
    name: 'an error is an alert when Run was pressed, and is said after a pause while someone types',
    async run({ open }) {
      const session = await open({ init, plainHttp: true });
      let page = await session.openTool('json-formatter');
      await field(page, 'input').fill('{"a": ');
      await page.locator('#run').click();
      await page.waitForSelector('#result [role="alert"]');
      await page.waitForTimeout(300);
      assert.deepEqual(await heard(page), [], 'the alert is enough');
      page = await openStill(session, 'roman-numerals');
      const message = async () => (await page.locator('#result .error').innerText()).trim();
      await field(page, 'input').fill('IIIIX!');
      await page.clock.runFor(200);
      await page.waitForSelector('#result .error');
      assert.equal(await page.locator('#result [role="alert"]').count(), 0);
      assert.deepEqual(await heard(page), []);
      await page.clock.runFor(1300);
      assert.deepEqual(await heard(page), [await message()]);
    },
  },
  {
    tool: 'password-generator',
    name: 'passwords and keys are not said, only that they are there',
    async run({ open }) {
      const session = await open({ init });
      const page = await session.openTool('password-generator');
      await page.locator('#run').click();
      const words = await hear(page), secrets = (await page.locator('#result .text-output').innerText()).trim().split('\n');
      assert.match(words.at(-1), /^Result: \d+ values\. Text with \d+ lines\.$/);
      assert.ok(secrets.every((secret) => secret.length > 7 && !words.join().includes(secret)));
    },
  },
  {
    tool: 'image-resize',
    name: 'the name of a chosen file is said, and the file that came out',
    async run({ open }) {
      const session = await open({ init });
      const page = await session.openTool('image-resize');
      await page.locator('#tool-form [type="file"]').setInputFiles({ name: 'red box.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>') });
      assert.deepEqual(await hear(page), ['red box.svg chosen.']);
      await page.locator('#run').click();
      await page.waitForSelector('#result .download-link');
      await page.waitForFunction(() => window.heard.some((words) => words.startsWith('Result')));
      assert.match((await heard(page)).at(-1), /^Result: Dimensions .*\. File red box-localkit\.png, [\d.]+ KB\.$/);
    },
  },
  {
    tool: 'word-counter',
    name: 'a long run says that it works, and that it was stopped, each once',
    async run({ open }) {
      const slow = [{ id: 'slow-check', name: 'Slow check', group: 'text', description: 'Takes long.', fields: [{ id: 'input', label: 'Input', type: 'textarea', value: 'a' }], run: 'async () => { await new Promise(() => {}); }' }];
      const session = await open({ init: `${init} try { localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(slow))}); } catch {}`, context: { bypassCSP: true } });
      const page = await session.openTool('slow-check');
      await page.locator('#run').click();
      assert.deepEqual(await hear(page), ['Working…']);
      await page.locator('#stop-run').click();
      assert.deepEqual(await hear(page), ['Stopped.']);
    },
  },
  {
    tool: 'recipes',
    name: 'the result of a recipe is said after the notice that it has ended',
    async run({ open }) {
      const session = await open({ init });
      const { page } = session;
      await page.goto(session.origin);
      await page.evaluate(() => localStorage.setItem('localkit:preferences', JSON.stringify({ recipes: [{ id: 'custom-0', title: 'Shout', text: 'Shout', glyph: 'cyan', icon: 'layers', steps: [{ id: 'uppercase', values: {} }] }] })));
      await page.goto('about:blank');
      await page.goto(`${session.origin}/#/recipes`);
      await page.locator('#recipe-input').fill('alpha beta');
      await page.locator('.recipe-row', { hasText: 'Shout' }).first().locator('[data-recipe-run]').click();
      assert.deepEqual(await hear(page), ['Result: ALPHA BETA.']);
      assert.deepEqual(await hearMessage(page), ['Recipe finished: Shout']);
      assert.match(await page.locator('#notice').innerText(), /Recipe finished: Shout/);
    },
  },
  {
    tool: 'home',
    name: 'the search says its own name first, and a tool that was opened from it is named by its title',
    async run({ open }) {
      const session = await open({ init });
      const { page } = session;
      await page.goto(`${session.origin}/#/privacy`);
      await page.waitForSelector('.global-search');
      await page.focus('.global-search');
      await page.keyboard.press('Enter');
      const marked = () => page.evaluate(() => [document.activeElement.id, document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.querySelector('strong').textContent]);
      await page.waitForSelector('#search-results .search-item');
      assert.deepEqual(await marked(), ['search-input', undefined], 'a marked result would be said instead of the field');
      await page.keyboard.press('ArrowDown');
      assert.equal((await marked())[1], await page.locator('#search-results .search-item strong').nth(1).innerText());
      await page.keyboard.type('json formatter');
      await page.waitForFunction(() => document.querySelector('#search-results .search-item strong')?.textContent === 'JSON Formatter');
      assert.deepEqual(await marked(), ['search-input', 'JSON Formatter']);
      await page.keyboard.press('Enter');
      await page.waitForSelector('#tool-form');
      assert.deepEqual(await page.evaluate(() => [document.activeElement.tagName, document.activeElement.textContent]), ['H1', 'JSON Formatter']);
      assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
    },
  },
  ...STUDIOS.map((id) => ({
    tool: id,
    name: `the menus of ${id} are menus with a name, and all they hold are menu items`,
    async run({ open }) {
      const session = await open();
      const page = await session.openTool(id);
      await page.waitForSelector('#tool-widget [data-menu]');
      const names = await page.locator('#tool-widget [data-menu]').allInnerTexts();
      assert.ok(names.length > 2);
      for (const name of names) {
        const head = page.locator(`#tool-widget [data-menu="${name}"]`);
        assert.deepEqual(await head.evaluate((node) => [node.getAttribute('aria-haspopup'), node.getAttribute('aria-expanded')]), ['menu', 'false']);
        await head.focus();
        await page.keyboard.press('ArrowDown');
        const list = page.getByRole('menu', { name, exact: true });
        await list.waitFor();
        await page.waitForFunction((name) => document.querySelector(`#tool-widget [data-menu="${name}"]`).getAttribute('aria-expanded') === 'true', name);
        assert.deepEqual(await list.evaluate((node) => [...node.children].filter((child) => child.getAttribute('role') !== 'menuitem' || !child.textContent.trim()).map((child) => child.outerHTML)), []);
        assert.equal(await list.getByRole('menuitem').first().evaluate((node) => node === document.activeElement), true);
        await page.keyboard.press('Escape');
        assert.deepEqual(await head.evaluate((node) => [node === document.activeElement, node.getAttribute('aria-expanded')]), [true, 'false']);
      }
      // VoiceOver with Chrome reads a button with a menu only in a menu bar.
      const bar = page.getByRole('menubar'), at = () => page.evaluate(() => document.activeElement.dataset.menu);
      assert.equal(await bar.count(), 1);
      assert.deepEqual(await bar.locator(':scope > .menu > [role=menuitem]').allInnerTexts(), names);
      for (const [key, place] of [['Home', 0], ['End', -1], ['ArrowRight', 0], ['ArrowLeft', -1]]) {
        await page.keyboard.press(key);
        assert.equal(await at(), names.at(place), key);
      }
    },
  })),
  {
    tool: 'text-suite',
    name: 'VoiceOver is not interrupted by the state of a menu button while it reads the entry that has the focus',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      await page.evaluate(() => {
        window.told = [];
        const add = (text) => window.told.push([performance.now(), text]);
        document.addEventListener('focusin', ({ target }) => add(target.textContent.trim()));
        new MutationObserver((list) => { for (const { target } of list) add(`${target.dataset.menu} ${target.getAttribute('aria-expanded')}`); }).observe(document.querySelector('[role=menubar]'), { subtree: true, attributeFilter: ['aria-expanded'] });
      });
      const told = async (key, count) => {
        await page.evaluate(() => { window.told = []; });
        await page.keyboard.press(key);
        await page.waitForFunction((count) => window.told.length >= count, count);
        return page.evaluate(() => window.told);
      };
      await page.locator('[data-menu=File]').focus();
      for (const [key, texts] of [['Enter', ['New document…', 'File true']], ['ArrowRight', ['Undo', 'File false', 'Edit true']], ['ArrowRight', ['Uppercase', 'Edit false', 'Transform true']]]) {
        const list = await told(key, texts.length);
        assert.deepEqual(list.map(([, text]) => text), texts);
        assert.ok(list[1][0] - list[0][0] > 250, `${key}: ${list[1][0] - list[0][0]} ms`);
      }
      // Back on the button, the state is there before the focus.
      await page.evaluate(() => { const head = document.querySelector('[data-menu=Transform]'); head.addEventListener('focus', () => { window.stateThen = head.getAttribute('aria-expanded'); }); });
      await told('Escape', 2);
      assert.equal(await page.evaluate(() => window.stateThen), 'false');
      // A menu that is left before its state was told stays closed.
      await page.keyboard.press('Enter');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      assert.equal(await page.locator('[data-menu=Transform]').getAttribute('aria-expanded'), 'false');
    },
  },
  {
    tool: 'word-counter',
    name: 'the tooltip of a button repeats its name, so that it is not read out as something else',
    async run({ open }) {
      const session = await open({ init, context: { permissions: [] } });
      const page = await session.openTool('word-counter');
      await field(page, 'input').fill('one two');
      await shows(page, 'Words 2');
      const others = (selector) => page.locator(selector).evaluateAll((nodes) => nodes.filter((node) => node.title && node.title !== node.getAttribute('aria-label')).map((node) => `${node.getAttribute('aria-label')} / ${node.title}`));
      assert.deepEqual(await others('.output-panel button[aria-label]'), []);
      await page.goto(`${session.origin}/#/browse`);
      await page.waitForSelector('[data-star]');
      assert.deepEqual(await others('[data-star]'), []);
      const star = page.locator('main [data-star]').first();
      await star.click();
      assert.match(await star.getAttribute('title'), /^Remove favorite ./);
      assert.deepEqual(await others('[data-star]'), []);
    },
  },
  {
    // Safari gives the focus to what stands around a button that is clicked. So do these events in every browser.
    tool: 'text-suite',
    name: 'a button that is clicked in Safari has the focus afterwards, but not one that leaves it to a text field',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      await page.waitForSelector('#tool-widget [data-menu]');
      const click = (selector) => page.locator(selector).first().evaluate((node) => {
        const at = { bubbles: true, cancelable: true, composed: true, view: window, detail: 1 };
        node.dispatchEvent(new PointerEvent('pointerdown', at));
        node.dispatchEvent(new MouseEvent('mousedown', at));
        node.dispatchEvent(new PointerEvent('pointerup', at));
        node.dispatchEvent(new MouseEvent('mouseup', at));
        node.dispatchEvent(new MouseEvent('click', at));
      });
      const active = () => page.evaluate(() => document.activeElement.dataset.menu ?? document.activeElement.tagName);
      await page.evaluate(() => document.activeElement.blur());
      await click('#tool-widget [data-menu="File"]');
      assert.equal(await active(), 'File');
      await page.keyboard.press('Escape');
      assert.deepEqual([await active(), await page.locator('#tool-widget [data-menu="File"]').getAttribute('aria-expanded')], ['File', 'false']);
      // A text field that has the focus keeps it, as far as the button's own program does not take it.
      await page.evaluate(() => { const box = document.createElement('input'); box.id = 'beside'; document.querySelector('#main').append(box); box.focus(); });
      await click('#tool-widget [data-menu="Edit"]');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'beside');
    },
  },
  {
    tool: 'word-counter',
    name: 'the same result and the same short message are said every time, also the first one of the page',
    async run({ open }) {
      const session = await open({ init, plainHttp: true }), page = await session.openTool('word-counter');
      await field(page, 'input').fill('one two three');
      await shows(page, 'Words 3');
      await page.waitForTimeout(1500);
      await heard(page);
      for (let i = 0; i < 3; i++) {
        await page.locator('#run').click();
        assert.deepEqual(await hear(page), ['Result: Words 3, Characters 13, Sentences 1, Reading time 1 min.']);
      }
      const star = page.locator('.tool-heading [data-star]');
      for (const words of ['Saved to favorites.', 'Removed from favorites.', 'Saved to favorites.']) {
        await star.click();
        assert.deepEqual(await hearMessage(page), [words]);
        assert.equal(await page.locator('#notice').innerText(), words);
      }
      await page.evaluate(() => { document.execCommand = () => true; if (navigator.clipboard) navigator.clipboard.writeText = async () => {}; });
      const said = [];
      for (let i = 0; i < 2; i++) { await page.locator('[data-action="copy-link"]').click(); said.push(...await hearMessage(page)); }
      assert.ok(said.length === 2 && said[0] && said[0] === said[1], said.join(' | '));
      assert.deepEqual(await page.evaluate(() => window.silent), [], 'said in a line that was not there, or in one that just had the same words');
    },
  },
  {
    tool: 'json-formatter',
    name: 'an offer to open a result and the note that autosave is off are said, and a missing entry only as an alert',
    async run({ open }) {
      const session = await open({ init });
      let page = await session.openTool('csv-to-json');
      await field(page, 'input').fill('name,city\nAda,London');
      await page.locator('#run').click();
      await page.waitForSelector('#result .download-link');
      await messages(page);
      await page.selectOption('[data-send-output]', 'data-suite');
      await page.waitForSelector('.result-offer button');
      assert.deepEqual(await hearMessage(page), [(await page.locator('.result-offer').textContent())]);
      page = await session.openTool('password-generator?chain=text-suite');
      await page.waitForSelector('#tool-widget [data-editor]');
      await page.locator('#run').first().click();
      const note = page.locator('.not-kept', { hasText: 'Autosave is off' });
      await note.waitFor();
      const off = await note.textContent();
      await page.waitForFunction((words) => window.messages.includes(words), off);
      assert.equal((await messages(page)).filter((words) => words === off).length, 1);
      assert.deepEqual(await page.evaluate(() => [window.silent, document.querySelectorAll('.result-offer[role], .not-kept[role], #notice[role]').length]), [[], 0]);
      // The result says what is missing as an alert. The short message is for those who do not see the result.
      await page.setViewportSize({ width: 360, height: 420 });
      page = await session.openTool('password-generator');
      await page.locator('#tool-form input[type=number]').first().fill('');
      await page.locator('#run').evaluate((node) => node.click());
      await page.waitForFunction(() => document.querySelector('#notice')?.textContent);
      const [alert, notice] = [await page.locator('#result [role=alert]').innerText(), await page.locator('#notice').innerText()];
      assert.ok(/^Enter a value for /.test(notice) && alert.includes(notice), `${alert} | ${notice}`);
      await page.waitForTimeout(500);
      assert.deepEqual(await messages(page), []);
    },
  },
  {
    tool: 'vault-suite',
    name: 'Vault Studio says a second time that the password is wrong, and the keyboard keeps its place',
    async run({ open }) {
      const session = await open({ init, plainHttp: true });
      await create(session);
      const page = await openStudio(session, 'vault-suite');
      const active = () => page.evaluate(() => Object.keys(document.activeElement.dataset)[0] ?? document.activeElement.localName);
      // Firefox reads out a status line that gets the same words again.
      const again = async (words) => assert.deepEqual(engine === 'firefox' ? [words] : await hearMessage(page), [words]);
      const status = page.locator('#tool-widget [role=status]').first();
      const says = (words) => page.waitForFunction((words) => document.querySelector('#tool-widget [role=status]').textContent.startsWith(words), words);
      for (const [i, press] of ['[data-master]', '[data-master]', '[data-unlock]', '[data-unlock]'].entries()) {
        await page.fill('[data-master]', `wrong ${i}`);
        await page.focus(press);
        await page.keyboard.press('Enter');
        if (i) await again('Wrong master password.'); else await says('Wrong');
        await page.waitForSelector('[data-unlock]:not([aria-disabled])');
        assert.equal(await active(), press.slice(6, -1));
      }
      assert.equal(await status.textContent(), 'Wrong master password.');
      for (const press of ['[data-master]', '[data-unlock]']) {
        await page.fill('[data-master]', PASSWORD);
        await page.focus(press);
        await page.keyboard.press('Enter');
        await says('Vault unlocked');
        assert.equal(await active(), 'entrySearch', 'the part that had the focus is hidden');
        await page.evaluate(() => document.querySelector('[data-lock-top]').click());
        await says('Locked');
        assert.equal(await active(), 'master');
      }
      // The buttons of the menu stay, so the focus does, too.
      await page.fill('[data-master]', PASSWORD);
      await page.keyboard.press('Enter');
      await says('Vault unlocked');
      await page.focus('[data-lock-top]');
      await page.keyboard.press('Enter');
      await says('Locked');
      assert.equal(await active(), 'lockTop');
    },
  },
  {
    tool: 'vault-suite',
    name: 'after a vault is made, the keyboard is in it, and what a dialog says again is said inside it',
    async run({ open }) {
      const session = await open({ init });
      const page = await openStudio(session, 'vault-suite');
      const active = () => page.evaluate(() => Object.keys(document.activeElement.dataset)[0] ?? document.activeElement.localName);
      await page.click('[data-create-open]');
      await page.fill('[data-new-master]', PASSWORD);
      await page.fill('[data-confirm-master]', 'something else');
      for (let i = 0; i < 3; i++) {
        await page.focus('[data-create]');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => /do not match/.test(document.querySelector('#tool-widget [role=status]').textContent));
        if (i && engine !== 'firefox') {
          assert.deepEqual(await hearMessage(page), ['Passwords do not match.']);
          assert.equal(await page.evaluate(() => [...document.querySelectorAll('[data-says] > p')].find((line) => line.textContent).closest('[role=dialog]') !== null), true);
        }
      }
      assert.deepEqual(await page.evaluate(() => window.silent), []);
      await page.fill('[data-confirm-master]', PASSWORD);
      await page.focus('[data-create]');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-add-entry]');
      assert.equal(await active(), 'entrySearch');
      // Of two keys, the one that stays gets the focus, and after the last one the list says that it is empty.
      for (let i = 0; i < 2; i++) { await page.click('[data-gen-key]'); await page.waitForFunction((count) => document.querySelectorAll('[data-key-del]').length === count, i + 1); }
      await page.locator('[data-key-del]').nth(1).focus();
      for (const left of [1, 0]) {
        await page.keyboard.press('Enter');
        await page.waitForFunction((count) => document.querySelectorAll('[data-key-del]').length === count, left);
        await arrived(page);
        assert.equal(await active(), left ? 'keyDel' : 'keyList');
      }
    },
  },
  {
    tool: 'text-suite',
    name: 'the message line of a dialog is laid out before it has words, and the line behind the dialog is silent until it closes',
    async run({ open }) {
      const session = await open();
      const seen = (page, line) => page.evaluate((line) => {
        const panel = [...document.querySelectorAll('#tool-widget [role=dialog]')].find((node) => node.checkVisibility()), own = panel?.querySelector(line), box = own?.getBoundingClientRect();
        const status = [...document.querySelectorAll('#tool-widget [role=status]')].find((node) => !node.closest('[role=dialog]'));
        return { isThere: own?.checkVisibility() ?? false, height: box && Math.round(box.height), words: own?.textContent, behind: status.getAttribute('aria-live'), more: panel ? panel.scrollHeight - panel.clientHeight : 0 };
      }, line);
      for (const [tool, opener, line, words, press, closer] of [
        ['text-suite', '[data-menu-action="create"]', '.dialog-status', null, null, '[data-create-close]'],
        ['document-suite', '[data-menu-action="doc-settings"]', '.dialog-status', /^Document saved/, '[data-save-spec]', '[data-dock-close]'],
        ['vault-suite', '[data-create-open]', '[data-dialog-note]', /at least|Enter|password/i, '[data-create]', '[data-create-cancel]'],
      ]) {
        const page = await openStudio(session, tool);
        assert.equal((await seen(page, line)).behind, null, tool);
        await page.locator(opener).first().evaluate((node) => node.click());
        await page.waitForFunction(() => [...document.querySelectorAll('#tool-widget [role=dialog]')].some((node) => node.checkVisibility()));
        const empty = await seen(page, line);
        assert.deepEqual([empty.isThere, empty.height, empty.words, empty.behind], [true, 0, '', 'off'], tool);
        if (press) {
          await page.locator(press).evaluate((node) => node.click());
          await page.waitForFunction((line) => [...document.querySelectorAll(line)].some((node) => node.checkVisibility() && node.textContent), line);
          const full = await seen(page, line);
          assert.match(full.words, words, tool);
          assert.ok(full.height > 10, `${tool}: ${full.height}`);
          assert.equal(full.behind, 'off', tool);
        }
        await page.locator(closer).first().evaluate((node) => node.click());
        assert.equal((await seen(page, line)).behind, null, tool + ', closed');
      }
    },
  },
  {
    tool: 'vault-suite',
    name: 'on a Mac, what a status line says as a dialog closes is said a moment later, because VoiceOver misses it',
    async run({ open }) {
      for (const platform of ['MacIntel', 'Linux x86_64']) {
        const session = await open({ init: `Object.defineProperty(Navigator.prototype, 'platform', { get: () => '${platform}' });\n${init}` });
        const page = await openStudio(session, 'vault-suite');
        // When the dialogs close and when words come into the lines for messages.
        await page.evaluate(() => {
          window.closed = -Infinity;
          const spoken = window.messages.push;
          window.messages.push = (words) => { window.after = performance.now() - window.closed; return spoken.call(window.messages, words); };
          new MutationObserver((records) => { if (records.some(({ target }) => target.hidden || target.localName === 'dialog' && !target.open)) window.closed = performance.now(); }).observe(document.body, { subtree: true, attributeFilter: ['hidden', 'open'] });
        });
        await page.click('[data-create-open]');
        await page.fill('[data-new-master]', PASSWORD);
        await page.fill('[data-confirm-master]', PASSWORD);
        await messages(page);
        await page.click('[data-create]');
        await page.waitForSelector('[data-add-entry]');
        if (platform === 'MacIntel') {
          const [words, ...more] = await hearMessage(page);
          assert.match(words, /^Vault unlocked/);
          assert.deepEqual(more, []);
          assert.ok(await page.evaluate(() => window.after) >= 380, 'too early for VoiceOver');
        } else {
          await page.waitForTimeout(1500);
          assert.deepEqual(await messages(page), [], 'the other screen readers read the status line itself');
        }
        // A short message that comes while a dialog is still open, and the dialog closes at once.
        await page.evaluate(() => {
          const dialog = document.body.appendChild(document.createElement('dialog'));
          dialog.showModal();
          document.querySelector('.tool-heading [data-star]').click();
          dialog.close();
        });
        assert.equal((await hearMessage(page)).length, 1);
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-says="message"] > p')].find((line) => line.textContent).closest('dialog') === null), 'said behind a closed dialog');
        if (platform === 'MacIntel') assert.ok(await page.evaluate(() => window.after) >= 380, 'too early for VoiceOver');
      }
    },
  },
  {
    tool: 'secure-notes',
    name: 'the line for messages of Secure Notes stays in the page, so that it is read out',
    async run({ open }) {
      const session = await open({ init }), page = await session.openTool('secure-notes');
      await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').isFirst = true; });
      const line = () => page.evaluate(() => { const [node, ...others] = document.querySelectorAll('#tool-widget [role=status]'); return [node.isFirst, others.length, node.textContent]; });
      const press = async (words, button) => { await page.fill('[data-pass]', words); await page.focus(button); await page.keyboard.press('Enter'); };
      await press('short', '[data-create]');
      assert.deepEqual(await line(), [true, 0, 'Use at least 8 characters.']);
      await press('shorter', '[data-create]');
      if (engine !== 'firefox') assert.deepEqual(await hearMessage(page), ['Use at least 8 characters.']);
      await press(PASSWORD, '[data-create]');
      await page.waitForSelector('[data-body]');
      assert.deepEqual(await line(), [true, 0, '']);
      await page.fill('[data-body]', 'half typed');
      await page.click('[data-lock]');
      await page.waitForSelector('[data-unlock]');
      await press('wrong horse', '[data-unlock]');
      await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent === 'Wrong passphrase.');
      assert.deepEqual(await line(), [true, 0, 'Wrong passphrase.']);
    },
  },
  {
    tool: 'snippets',
    name: 'the focus goes to a new row at once, in Firefox when NVDA has read the rows, and never away from where the user has gone',
    async run({ open }) {
      const session = await open();
      await session.page.goto(session.origin);
      await session.page.evaluate(() => localStorage.setItem('localkit:snippets', JSON.stringify(['a', 'b', 'c', 'd'].map((name) => ({ name, body: 'x' })))));
      const page = await session.openTool('snippets');
      await page.waitForFunction(() => document.querySelectorAll('[data-del]').length === 4);
      await page.evaluate(() => {
        window.times = {};
        new MutationObserver(() => { window.times.rows = performance.now(); }).observe(document.querySelector('[data-del]').closest('.snippet-row').parentElement, { childList: true });
        document.addEventListener('focusin', () => { window.times.focus = performance.now(); });
      });
      const rows = (count) => page.waitForFunction((count) => document.querySelectorAll('[data-del]').length === count, count);
      await enter(page, '[data-del]');
      await rows(3);
      assert.deepEqual(await focused(page), ['del', false]);
      const waited = await page.evaluate(() => window.times.focus - window.times.rows);
      assert.ok(engine === 'firefox' ? waited > 150 : waited < 20, `${waited} ms`);
      // Another control gets the focus right after the rows have changed.
      await page.locator('[data-del]').first().focus();
      await page.evaluate(() => new Promise((done) => {
        const list = document.querySelector('[data-del]').closest('.snippet-row').parentElement;
        new MutationObserver((_, watch) => { watch.disconnect(); document.querySelector('#tool-widget input').focus(); done(); }).observe(list, { childList: true });
        document.activeElement.click();
      }));
      await rows(2);
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => document.activeElement.localName), 'input');
      // Two changes in a row: the second one comes while the focus is still awaited.
      await page.locator('[data-del]').first().focus();
      await page.evaluate(() => { document.activeElement.click(); document.querySelector('[data-del]').click(); });
      await rows(0);
      await page.waitForTimeout(500);
      assert.notEqual(await page.evaluate(() => document.activeElement.localName), 'body');
    },
  },
  {
    tool: 'pdf-presentation',
    name: 'on the last page, the button that has led there keeps the focus until the keyboard goes on',
    async run({ open }) {
      const session = await open(), page = await session.openTool('pdf-presentation');
      await page.locator('#tool-form [type="file"]').setInputFiles(await pdf(3));
      await page.locator('#run').click();
      const at = (number) => page.waitForFunction((words) => document.querySelector('.presentation-controls span')?.textContent === words, `Page ${number} of 3`, { timeout: 60000 });
      await at(1);
      for (const number of [2, 3]) { await enter(page, '.presentation-controls [data-next]'); await at(number); }
      assert.deepEqual(await focused(page), ['next', true]);
      await page.keyboard.press('Enter');
      assert.deepEqual([await focused(page), await page.locator('.presentation-controls [data-next]').evaluate((node) => node.disabled)], [['next', true], false]);
      await enter(page, '.presentation-controls [data-prev]');
      await at(2);
      assert.deepEqual([await focused(page), await page.locator('.presentation-controls [data-next]').evaluate((node) => [node.disabled, node.hasAttribute('aria-disabled')])], [['prev', false], [false, false]]);
      await page.keyboard.press('Enter');
      await at(1);
      assert.deepEqual(await focused(page), ['prev', true]);
      await page.locator('.presentation-controls [data-next]').focus();
      assert.equal(await page.locator('.presentation-controls [data-prev]').evaluate((node) => node.disabled), true, 'without the focus it is simply switched off');
    },
  },
  {
    tool: 'case-converter',
    name: 'the button that has deleted the last preset keeps the focus',
    async run({ open }) {
      const session = await open(), page = await session.openTool('case-converter');
      await page.evaluate(() => { window.prompt = () => 'Mine'; window.confirm = () => true; });
      await enter(page, '[data-action="save-preset"]');
      await page.waitForFunction(() => document.querySelector('#preset-select').options.length === 2);
      await page.locator('#preset-select').selectOption('Mine');
      await enter(page, '[data-action="delete-preset"]');
      await page.waitForFunction(() => document.querySelector('#preset-select').options.length === 1);
      assert.deepEqual([await focused(page), await page.evaluate(() => document.activeElement.dataset.action)], [['action', true], 'delete-preset']);
    },
  },
  {
    tool: 'pdf-suite',
    name: 'Clear crop and Clear page annotations keep the focus after there is nothing left to clear',
    async run({ open }) {
      const session = await open(), page = await session.openTool('pdf-suite');
      await page.locator('[data-open]').setInputFiles(await pdf(1));
      await says(page, 'Loaded');
      await page.locator('[data-pdf-tool="crop"]').click();
      await page.locator('[data-crop-top]').fill('20');
      await enter(page, '[data-apply-cropbox]');
      await page.waitForFunction(() => /cropped T20%/.test(document.querySelector('[data-page-info]').textContent));
      await enter(page, '[data-clear-cropbox]');
      await page.waitForFunction(() => !/cropped/.test(document.querySelector('[data-page-info]').textContent));
      assert.deepEqual(await focused(page), ['clearCropbox', true]);
      await page.locator('[data-pdf-tool="rect"]').click();
      const box = await page.locator('[data-rotor]').boundingBox();
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(() => !document.querySelector('[data-clear-anno]').disabled);
      await page.locator('[data-pdf-tool="select"]').click();
      await enter(page, '[data-clear-anno]');
      await says(page, 'Page annotations cleared.');
      assert.deepEqual(await focused(page), ['clearAnno', true]);
    },
  },
  {
    tool: 'video-suite',
    name: 'after Stop export, the focus is on Export, because the button to stop is gone',
    timeout: 240000,
    async run({ open, fixtures }) {
      const session = await open(), page = await session.openTool('video-suite');
      await page.locator('[data-add-clips]').setInputFiles(join(await fixtures(), 'video.mp4'));
      await says(page, 'Added 1 clip');
      await enter(page, '[data-export]');
      const stop = page.locator('[data-export-stop]');
      await stop.waitFor();
      await stop.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-export-status]').textContent === 'Export stopped.', null, { timeout: 60000 });
      assert.deepEqual([await focused(page), await stop.isVisible()], [['export', false], false]);
    },
  },
  {
    tool: 'vector-suite',
    name: 'after the last element is deleted on the list, the list has the focus and says that it is empty',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vector-suite');
      const rows = (count) => page.waitForFunction((count) => document.querySelectorAll('[data-el-row]').length === count, count);
      for (const [i, tool] of ['rect', 'ellipse'].entries()) { await page.locator(`[data-vector-tool=${tool}]`).click(); await enter(page, '[data-add]'); await rows(i + 1); }
      await enter(page, '[data-el-del]');
      await rows(1);
      assert.deepEqual(await focused(page), ['elDel', false]);
      await page.keyboard.press('Enter');
      await rows(0);
      assert.deepEqual([await focused(page), await page.evaluate(() => document.activeElement.innerText.trim())], [['elementList', false], 'No elements yet.']);
    },
  },
  {
    tool: 'text-suite',
    name: 'an earlier project is opened and deleted with the keyboard, which keeps its place',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      const list = () => page.locator('.earlier-projects:not([hidden]) [data-open-earlier]').allTextContents();
      const until = (count) => page.waitForFunction((count) => document.querySelectorAll('.earlier-projects:not([hidden]) [data-open-earlier]').length === count, count, { timeout: 60000 });
      const make = async (name, words) => {
        await page.locator('[data-create-open]').evaluate((node) => node.click());
        await page.locator('[data-create-name]').fill(name);
        await page.locator('[data-create-go]').click();
        await page.locator('[data-editor]').fill(words);
        await settled(page, 'text');
      };
      for (const [name, words] of [['One', 'first words'], ['Two', 'second words'], ['Three', 'third words']]) await make(name, words);
      await until(2);
      await enter(page, '[data-open-earlier]');
      await page.waitForFunction(() => document.querySelector('[data-editor]').value !== 'third words');
      await page.waitForFunction(() => document.activeElement.dataset.openEarlier === '');
      assert.equal((await list()).length, 2);
      await enter(page, '[data-delete-earlier]');
      await until(1);
      assert.deepEqual(await focused(page), ['deleteEarlier', false]);
      await page.keyboard.press('Enter');
      await page.waitForSelector('.earlier-projects', { state: 'hidden' });
      assert.equal(await page.evaluate(() => document.activeElement.localName), 'button');
    },
  },
  {
    tool: 'home',
    name: 'no two buttons that are shown together have the same name, or the row that they are in has one of its own',
    timeout: 240000,
    async run({ open }) {
      const session = await open({ dialogs: 'accept' }), { page } = session;
      // The names of all visible buttons, each with the names of the groups around it
      const twice = async (shown = page) => {
        const names = await shown.locator('main button:visible').evaluateAll((nodes) => nodes.map((node) => {
          const groups = [];
          for (let at = node.parentElement; at; at = at.parentElement) if (/^(?:group|region|dialog|listbox)$/.test(at.getAttribute('role') ?? '')) groups.push(at.getAttribute('aria-label') ?? '');
          const isMenu = node.closest('[role=menu]') || node.hasAttribute('aria-haspopup');
          return isMenu ? '' : [node.getAttribute('aria-label') ?? node.textContent.replace(/\s+/g, ' ').trim(), ...groups].join(' < ');
        }));
        return [...new Set(names.filter((name, i) => name && names.indexOf(name) !== i))];
      };
      await session.openTool('audio-suite');
      await page.locator('[data-add-tracks]').setInputFiles([wavFile('one.wav', 1), wavFile('two.wav', 1)]);
      await page.waitForFunction(() => document.querySelectorAll('[data-track-list] [role=group]').length === 2, null, { timeout: 60000 });
      assert.deepEqual(await twice(), [], 'tracks');
      assert.deepEqual(await page.locator('[data-track-list] > [role=group]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))), ['one', 'two']);
      await session.openTool('document-suite');
      await page.locator('[data-add-item]').first().evaluate((node) => { node.click(); node.click(); });
      assert.deepEqual(await twice(), [], 'items of a document');
      await session.openTool('social-suite');
      await page.locator('[data-add-text]').evaluate((node) => { node.click(); node.click(); });
      assert.deepEqual(await twice(), [], 'headlines');
      const vault = await create(session);
      for (let i = 0; i < 2; i++) {
        await vault.click('[data-gen-key]');
        await vault.waitForFunction((count) => document.querySelectorAll('[data-key-del]').length === count, i + 1);
        await vault.waitForTimeout(1100); // Keys with the same name are told apart by their time.
      }
      for (const [i, name] of ['a.txt', 'b.txt'].entries()) {
        await vault.locator('[data-add-file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
        await vault.waitForFunction((count) => document.querySelectorAll('[data-file-row]').length === count, i + 1);
      }
      assert.deepEqual(await twice(vault), ['Lock now', 'Download encrypted backup'], 'files and keys; these two buttons do the same at both places');
    },
  },
  {
    tool: 'text-suite',
    name: 'a menu that opens with Enter gives the focus to its first entry, and from menu to menu no button has it in between',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      await page.waitForSelector('#tool-widget [data-menu]');
      await page.evaluate(() => { window.went = []; document.addEventListener('focusin', ({ target }) => window.went.push(target.dataset.menu ? `[${target.dataset.menu}]` : target.textContent.trim())); });
      const went = async (key) => { await page.evaluate(() => { window.went = []; }); await page.keyboard.press(key); return page.evaluate(() => window.went); };
      const first = (menu) => page.evaluate((menu) => document.querySelector(`#tool-widget [data-menu="${menu}"]`).parentElement.querySelector('.menu-list [data-menu-action]').textContent.trim(), menu);
      const [one, two] = await page.locator('#tool-widget [data-menu]').evaluateAll((nodes) => nodes.map((node) => node.dataset.menu));
      await page.focus(`#tool-widget [data-menu="${one}"]`);
      for (const key of ['Enter', 'Space']) {
        assert.deepEqual(await went(key), [await first(one)], key);
        assert.deepEqual(await went('ArrowRight'), [await first(two)]);
        assert.deepEqual(await went('ArrowLeft'), [await first(one)]);
        assert.equal(await page.locator('#tool-widget .menu-list:visible').count(), 1);
        assert.deepEqual(await went('Escape'), [`[${one}]`]);
        assert.equal(await page.locator('#tool-widget .menu-list:visible').count(), 0);
      }
      // A click with the mouse leaves the focus on the button.
      await page.click(`#tool-widget [data-menu="${two}"]`);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.menu), two);
    },
  },
  {
    name: 'closed menus stay laid out for VoiceOver, without a size and out of the way of the keyboard',
    timeout: 120000,
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 800 } }), wrong = [];
      for (const id of ['image-editor', 'text-suite', 'document-suite', 'data-suite', 'vector-suite', 'social-suite', 'pdf-suite', 'video-suite', 'audio-suite', 'vault-suite', 'gif-editor']) {
        const page = await session.openTool(id);
        await page.waitForSelector('#tool-widget [data-menu]');
        for (const width of [390, 800, 1280]) {
          await page.setViewportSize({ width, height: 800 });
          const seen = await page.evaluate(() => [...document.querySelectorAll('#tool-widget .menu-list')].map((list) => {
            const { display, visibility } = getComputedStyle(list), box = list.getBoundingClientRect(), item = list.querySelector('button');
            item.focus();
            return [display, visibility, box.width, box.height, document.activeElement === item].join(' ');
          }));
          if (!seen.length || seen.some((one) => one !== 'flex hidden 0 0 false')) wrong.push(`${id}, ${width} pixels: ${seen}`);
        }
      }
      assert.deepEqual(wrong, []);
    },
  },
  ...Object.entries({ 'image-editor': '[data-start-create]', 'pdf-suite': '[data-create-open]', 'data-suite': '[data-create-open]', 'document-suite': '[data-create-open]', 'video-suite': '[data-create-open]', 'audio-suite': '[data-create-open]', 'vector-suite': '[data-create-open]', 'text-suite': '[data-create-open]' }).map(([id, opener]) => ({
    tool: id,
    name: `the presets for a new project in ${id} keep the focus and say which one is chosen`,
    async run({ open }) {
      const session = await open(), page = await session.openTool(id);
      await page.waitForSelector('#tool-widget [data-menu]');
      await page.locator(opener).first().evaluate((node) => node.click());
      const presets = page.locator('.create-preset:visible');
      await presets.first().waitFor();
      const count = await presets.count();
      assert.ok(count > 1);
      for (const at of [count - 1, 0]) {
        await presets.nth(at).focus();
        await page.keyboard.press('Enter');
        assert.deepEqual(await presets.evaluateAll((nodes) => nodes.map((node) => [node.getAttribute('aria-pressed'), node === document.activeElement])), Array.from({ length: count }, (_, i) => [String(i === at), i === at]));
      }
    },
  })),
];
