// Very thin pictures in browsers that skip pixels, texts whose names belong to films as well, long pasted texts, messages
// for what cannot be passed on, and the import of a profile with a long sheet.
import assert from 'node:assert/strict';

const show = async (session, route = '') => {
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/#/${route}`);
  await session.page.waitForSelector('#main > *');
  return session.page;
};
const route = (page, id) => page.waitForFunction((tool) => location.hash.startsWith('#/tool/' + tool), id).catch(async () => assert.equal(await page.evaluate(() => location.hash), '#/tool/' + id));
const notice = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#notice:not([hidden])')?.textContent || ''), pattern.source).catch(async () => assert.match((await page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent)) || 'no message', pattern));
// Pastes into the page beside every field: a text, or a file with the type that the browser gives it.
const paste = (page, { text, file }) => page.evaluate(([words, one]) => {
  const data = new DataTransfer();
  if (words != null) data.setData('text/plain', Array.isArray(words) ? words[0] + words[1].repeat(words[2]) : words);
  if (one) data.items.add(new File([Array.isArray(one.content) ? Uint8Array.from(one.content) : one.content], one.name, { type: one.type }));
  document.activeElement?.blur();
  document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, [text, file]);
// 9.5 million characters with an inch mark, which has no partner.
const LONG = ['The 5" pipe\n', 'plain words here\n', 560000];
const code = 'export const answer: number = 42;\n';
// The start of an MPEG film: parts of 188 bytes, each with the same head.
const film = Array.from({ length: 188 * 12 }, (_, at) => [0x47, 0x40, 0, 0x10, 0][at % 188] ?? 255);

export const checks = [
  {
    tool: 'instagram-post-image',
    name: 'a picture of one row of pixels does not freeze a browser that skips pixels when it makes pictures smaller',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('instagram-post-image');
      // LocalKit draws a small test. Firefox answers 255 where Chromium averages. Safari gets a test of its own, 15 pixels wide.
      await page.evaluate(() => {
        const read = CanvasRenderingContext2D.prototype.getImageData, create = document.createElement;
        CanvasRenderingContext2D.prototype.getImageData = function (...area) { const pixels = read.apply(this, area), { width, height } = this.canvas; if (height === 1 && [1, 15].includes(width)) { window.asked = true; if (width === 1) pixels.data[0] = 255; } return pixels; };
        let canvases = 0;
        document.createElement = function (name, ...rest) { if (name === 'canvas' && ++canvases > 500) throw new Error('Too many canvases.'); return create.call(this, name, ...rest); };
      });
      const line = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 3000; canvas.height = 1; canvas.getContext('2d').fillRect(0, 0, 3000, 1); return canvas.toDataURL().split(',')[1]; });
      await page.selectOption('#tool-form [name="fit"]', 'Contain');
      await page.setInputFiles('#tool-form input[type=file]', { name: 'line.png', mimeType: 'image/png', buffer: Buffer.from(line, 'base64') });
      await page.click('#run');
      await page.waitForFunction(() => document.querySelector('#result a[download], #result .result-error, #result [role=alert]'));
      assert.doesNotMatch(await page.locator('#result').innerText(), /Too many/);
      assert.equal(await page.locator('#result a[download]').count() > 0 && await page.evaluate(() => window.asked), true);
    },
  },
  {
    tool: 'recipes',
    name: 'a recipe reads text files whose type is that of a film or sound, and refuses real films',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await show(session, 'recipes');
      await page.selectOption('[data-step-tool="0"]', 'word-counter');
      const run = async (name, mimeType, content) => {
        await page.setInputFiles('#recipe-files', { name, mimeType, buffer: Buffer.from(content) });
        await page.click('[data-recipe-run-draft]');
        await page.waitForFunction(() => /^(?:Done|Failed)/m.test(document.querySelector('#recipe-log')?.innerText || ''));
        return page.locator('#recipe-log').innerText();
      };
      for (const [name, type] of [['app.ts', 'video/mp2t'], ['go.mod', 'audio/x-mod'], ['list.m3u', 'audio/x-mpegurl']]) assert.match(await run(name, type, 'one two three'), /^Done/m, name);
      assert.match(await run('film.ts', 'text/vnd.trolltech.linguist', film), /film\.ts is not a text file/);
    },
  },
  {
    tool: 'home',
    name: 'the content of a pasted file decides between a text tool and a film tool',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await show(session);
      await paste(page, { file: { name: 'app.ts', type: 'video/mp2t', content: code } });
      await route(page, 'eol-fixer');
      page = await show(session);
      await paste(page, { file: { name: 'film.ts', type: 'text/vnd.trolltech.linguist', content: film } });
      await route(page, 'video-inspector');
    },
  },
  {
    tool: 'home',
    name: 'a long text with an inch mark opens a tool, can be sent on and leaves the Recipes page usable',
    async run({ open }) {
      // Text boxes and results are not drawn: that takes the browser longer than all the rest.
      const init = () => document.addEventListener('DOMContentLoaded', () => { document.head.append(Object.assign(document.createElement('style'), { textContent: 'textarea, #result { display: none !important; }' })); });
      const session = await open({ plainHttp: true, init });
      let page = await show(session);
      await paste(page, { text: LONG });
      await route(page, 'word-counter');
      page = await show(session, 'tool/lowercase');
      await page.waitForSelector('#tool-form [name="input"]', { state: 'attached' });
      await page.evaluate(([first, line, count]) => { document.querySelector('#tool-form [name="input"]').value = first + line.repeat(count); document.querySelector('#tool-form').requestSubmit(); }, LONG);
      await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && !document.querySelector('#result .result-empty') && document.querySelector('[data-action="send-to"]'), null, { timeout: 60000 });
      await page.evaluate(() => document.querySelector('[data-action="send-to"]').click());
      await page.waitForFunction(() => document.querySelectorAll('#send-to-panel:not([hidden]) [data-send-to]').length > 3);
      page = await show(session, 'recipes');
      await page.waitForSelector('#recipe-input', { state: 'attached' });
      await page.evaluate(([first, line, count]) => { const box = document.querySelector('#recipe-input'); box.value = first + line.repeat(count); box.dispatchEvent(new Event('input', { bubbles: true })); location.hash = '#/settings'; }, LONG);
      await page.waitForSelector('[data-backup-files]', { state: 'attached' });
      await page.evaluate(() => { location.hash = '#/recipes'; });
      await page.waitForSelector('[data-recipe-add-step]');
      const steps = await page.locator('[data-step-tool]').count();
      await page.evaluate(() => document.querySelector('[data-recipe-add-step]').click());
      await page.waitForFunction((count) => document.querySelectorAll('[data-step-tool]').length === count + 1, steps);
    },
  },
  {
    tool: 'home',
    name: 'a paste that nothing can use and a result that cannot be passed on say so',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await show(session);
      await paste(page, { text: '  \n ' });
      await notice(page, /clipboard holds no text or file/);
      page = await show(session, 'tool/email-normalizer');
      await page.waitForSelector('#tool-form');
      await paste(page, { text: 'anna@example.org' });
      await notice(page, /click into a text field/);
      page = await show(session, 'tool/zip-create');
      await page.setInputFiles('#tool-form input[type=file]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') });
      await page.click('#run');
      await page.waitForSelector('#result a[download]');
      // As for a file that has gone from the disk.
      await page.evaluate(() => { Blob.prototype.arrayBuffer = () => Promise.reject(new Error('This file is gone.')); });
      await page.click('[data-action="send-to"]');
      await notice(page, /cannot be passed on: This file is gone/);
    },
  },
  {
    tool: 'settings',
    name: 'importing a profile with a sheet of 26,000 rows does not freeze the page',
    alone: true,
    async run({ open }) {
      const session = await open({ plainHttp: true }), sheet = JSON.stringify({ savedAt: 5, projectTitle: 'Sheet', sheets: [{ name: 'Sheet', columns: ['a', 'b'], rows: Array.from({ length: 26000 }, (_, at) => [String(at), 'x' + (at % 7)]) }], activeSheet: 0 });
      let page = await show(session);
      await page.evaluate((text) => localStorage.setItem('localkit:autosave-data', text), sheet);
      page = await show(session, 'settings');
      await page.waitForSelector('#profile-import', { state: 'attached' });
      // The longest wait between two timers. The import loads the page again, so it is kept outside of the page.
      await page.evaluate(() => {
        window.confirm = (text) => { sessionStorage.setItem('asked', text); return true; };
        sessionStorage.setItem('longest', 0);
        let last = performance.now();
        setInterval(() => { const now = performance.now(); sessionStorage.setItem('longest', Math.max(Number(sessionStorage.getItem('longest')), now - last)); last = now; }, 10);
      });
      // In the file the sheet has got more to it, so nothing here is lost.
      const profile = { 'localkit:autosave-data': sheet.replace('"activeSheet"', '"note":1,"activeSheet"'), 'localkit:scratchpad': '"hello"' };
      await page.setInputFiles('#profile-import', { name: 'localkit-profile.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(profile)) });
      await page.waitForFunction(() => localStorage.getItem('localkit:scratchpad')?.trimEnd() === '"hello"', null, { timeout: 60000 });
      await page.waitForFunction(() => document.querySelector('#notice:not([hidden])')?.textContent.includes('Profile imported.'));
      const { asked, longest } = await page.evaluate(() => ({ asked: sessionStorage.getItem('asked'), longest: Number(sessionStorage.getItem('longest')) }));
      assert.equal(asked, null);
      // Comparing the two sheets row by row with each other stopped the page for 8 s, now it takes less than 0.1 s.
      assert.ok(longest < 1500, `the page stood still for ${Math.round(longest)} ms`);
    },
  },
];
