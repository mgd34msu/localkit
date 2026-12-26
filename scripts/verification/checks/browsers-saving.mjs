// What stays of a project when its tab closes in the middle of the work, and of its files when another tab takes the project
// over. GitHub runs these in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inWebKit } from '../other-browsers.mjs';
import { EDITS, LEAVE, descriptions, editor, filesOf, looks, picker, picture, pixel, says, setField, settled, statusOf, wait } from './autosave.mjs';

// Closes the tab and returns a new one with the same Studio.
const CLOSE = {
  'the tab is closed': LEAVE['closing the tab'],
  'the tab is closed with a question before': async (session, page, tool) => {
    const next = await session.context.newPage(), closed = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await closed;
    await next.goto(`${session.origin}/#/tool/${tool}`);
    return next;
  },
  'another address is opened': async (session, page, tool) => {
    await page.goto('about:blank');
    await page.goto(`${session.origin}/#/tool/${tool}`);
    return page;
  },
};
// What a closing page leaves behind until the next visit.
const leftHere = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('localkit-leaving:') || key === 'localkit-room'));
const until = async (test, text) => { for (let tries = 0; tries < 150; tries++, await wait(100)) if (await test()) return; assert.fail(text); };
const colored = (page, name, color, width, height, noise = false) => page.evaluate(([fill, w, h, isNoisy]) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }), context = canvas.getContext('2d');
  context.fillStyle = fill;
  context.fillRect(0, 0, w, h);
  if (isNoisy) {
    const data = context.getImageData(0, 0, w, h), numbers = new Uint32Array(data.data.buffer);
    for (let i = 0, value = 1; i < numbers.length; i++) { value = Math.imul(value, 48271) + 11; numbers[i] = value | 0xff000000; }
    context.putImageData(data, 0, 0);
  }
  return canvas.toDataURL('image/png').split(',')[1];
}, [color, width, height, noise]).then((data) => ({ name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }));

const TEXTS = [
  ['text-suite', 'text', (page, word) => editor(page).fill(word), (page) => editor(page).inputValue()],
  ['document-suite', 'document', (page, word) => setField(page, '[data-doc-title]', word), (page) => page.locator('[data-doc-title]').first().inputValue()],
  ['data-suite', 'data', (page, word) => setField(page, '[data-cell-r="0"][data-cell-c="0"]', word), (page) => page.locator('[data-cell-r="0"][data-cell-c="0"]').first().inputValue()],
];
// Every file that the page reads waits until window.goOn() is called, as large ones do on a slow computer.
const holdsFiles = () => {
  const held = new Promise((resolve) => { window.goOn = resolve; }), { arrayBuffer } = Blob.prototype, { createImageBitmap: read } = window;
  window.waits = 0;
  const later = async () => { window.waits++; await held; };
  Blob.prototype.arrayBuffer = async function () { await later(); return arrayBuffer.call(this); };
  window.createImageBitmap = async (...values) => { await later(); return read.apply(window, values); };
};
const fieldsOf = (page, ...selectors) => page.evaluate((list) => list.map((selector) => document.querySelector('#tool-widget ' + selector).value).join(' | '), selectors);
// What the user can change while the files of the stored project are still being read, and what is there at the next visit
const EARLY = {
  'social-suite': {
    begin: EDITS['social-suite'].begin, edit: (page) => setField(page, '#tool-widget [data-caption]', 'LAST WORDS'),
    shown: async (page) => `${await fieldsOf(page, '[data-caption]')}, ${await pixel(page, 20, 60).then((color) => { const [red, , blue] = color.split(',').map(Number); return red < 10 && blue > 180 ? 'picture' : 'background'; })}`, after: 'LAST WORDS, picture',
  },
  'document-suite': {
    async begin(page) { await setField(page, '[data-doc-title]', 'Offer'); await picker(page, '[data-logo-image]').setInputFiles(await picture(page, 'logo.png', '#c00000', 200, 100)); await page.waitForFunction(() => document.querySelector('[data-logo-image]').files.length === 1); },
    edit: (page) => setField(page, '[data-doc-title]', 'LAST WORDS'),
    shown: (page) => page.evaluate(() => `${document.querySelector('[data-doc-title]').value}, ${document.querySelector('[data-logo-image]').files[0]?.name}`), after: 'LAST WORDS, logo.png',
  },
  'video-suite': {
    begin: EDITS['video-suite'].begin, edit: (page) => setField(page, '#tool-widget [data-export-name]', 'last-words'),
    shown: async (page) => `${await fieldsOf(page, '[data-export-name]')}, ${await page.locator('[data-clip] strong').allTextContents()}`, after: 'last-words, 1. video.mp4',
  },
  'audio-suite': {
    begin: EDITS['audio-suite'].begin, async edit(page) { await setField(page, '#tool-widget [data-export-name]', 'last-words'); await setField(page, '#tool-widget [data-master-volume]', '60'); },
    shown: async (page) => `${await fieldsOf(page, '[data-export-name]', '[data-master-volume]')}, ${await page.locator('#tool-widget [data-track-name]').evaluateAll((nodes) => nodes.map((node) => node.value))}`, after: 'last-words | 60, one,two',
  },
  'gif-editor': {
    begin: EDITS['gif-editor'].begin, edit: (page) => setField(page, '#tool-widget [data-width]', '123'),
    shown: async (page) => `${await fieldsOf(page, '[data-width]')}, ${await page.locator('.frame-card').count()}`, after: '123, 4',
  },
  'pdf-suite': {
    begin: EDITS['pdf-suite'].begin, edit: (page) => setField(page, '#tool-widget [data-stamp-watermark]', 'LAST WORDS'),
    shown: async (page) => `${await fieldsOf(page, '[data-stamp-watermark]')}, ${await page.locator('[data-page-info]').textContent()}`, after: /^LAST WORDS, Page 1/,
  },
};
// A tab that stands still for a moment, as a browser does it with one in the background: it gives no answer to the others.
const standsStill = () => {
  const { postMessage } = BroadcastChannel.prototype;
  window.isStill = false;
  BroadcastChannel.prototype.postMessage = function (data) { if (!(window.isStill && data?.here)) postMessage.call(this, data); };
};
// Counts the files that came out of the database and are stored in it once more, as they are or in another File.
const countsTied = () => {
  const { get, put, add } = IDBObjectStore.prototype, { slice } = Blob.prototype, tied = new WeakSet();
  window.tied = 0;
  IDBObjectStore.prototype.get = function (key) {
    const request = get.call(this, key);
    request.addEventListener('success', () => { if (request.result instanceof Blob) tied.add(request.result); });
    return request;
  };
  for (const [name, own] of Object.entries({ put, add })) IDBObjectStore.prototype[name] = function (value, ...key) { if (tied.has(value)) window.tied++; return own.call(this, value, ...key); };
  Blob.prototype.slice = function (...place) { const part = slice.apply(this, place); if (tied.has(this)) tied.add(part); return part; };
  for (const name of ['Blob', 'File']) window[name] = new Proxy(window[name], { construct(target, values, made) {
    const file = Reflect.construct(target, values, made);
    if (Array.isArray(values[0]) && values[0].some((part) => tied.has(part))) tied.add(file);
    return file;
  } });
};

export const checks = [
  ...Object.entries(CLOSE).flatMap(([how, close]) => Object.entries(EDITS).map(([tool, { studio, begin, edit, shown, before, after }]) => ({
    tool,
    name: `a project in ${tool} that was begun this moment, and a change of this moment, are there after ${how} over plain HTTP`,
    timeout: 90000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open({ plainHttp: true });
      let page = await session.openTool(tool);
      await begin(page, folder);
      page = await close(session, page, tool);
      await says(page, /^Restored/);
      await looks(shown, page, before, 'the new project');
      await edit(page);
      page = await close(session, page, tool);
      await says(page, /^Restored/);
      await looks(shown, page, after, 'the change');
      await settled(page, studio);
      assert.deepEqual(await leftHere(page), []);
      assert.ok(!Object.keys(await filesOf(page, studio)).some((name) => name.endsWith('-leaving')));
    },
  }))),
  ...Object.entries(EARLY).map(([tool, { begin, edit, shown, after }]) => ({
    tool,
    name: `a change in ${tool} while the files of the project are still being read stays, also when the tab closes before they are there`,
    timeout: 120000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open({ plainHttp: true }), { studio } = EDITS[tool] || { studio: 'document' };
      let page = await session.openTool(tool);
      await begin(page, folder);
      await settled(page, studio);
      for (const how of ['the tab closes', 'the Studio is left', 'the files come later']) {
        const early = await session.context.newPage();
        await early.addInitScript(holdsFiles);
        await page.close();
        await early.goto(`${session.origin}/#/tool/${tool}`);
        await early.waitForFunction(() => window.waits > 0 && document.querySelector('#tool-widget [role=status]'));
        await edit(early);
        page = early;
        if (how === 'the tab closes') page = await LEAVE['closing the tab'](session, page, tool);
        else if (how === 'the Studio is left') { await page.evaluate(() => { location.hash = '#/browse'; }); await wait(1500); page = await LEAVE['closing the tab'](session, page, tool); }
        else await page.evaluate(() => window.goOn());
        await says(page, /^Restored/);
        await looks(shown, page, after instanceof RegExp ? after : new RegExp(`^${after.replace(/[|.]/g, '\\$&')}$`), how);
        await settled(page, studio);
      }
      assert.deepEqual(await leftHere(page), []);
    },
  })),
  ...TEXTS.map(([tool, studio, edit, shown]) => ({
    tool,
    name: `the last word in ${tool} is there after the tab was closed, also in a long text`,
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp: true }), long = 'žluťoučký kůň '.repeat(tool === 'text-suite' ? 40000 : 10);
      let page = await session.openTool(tool);
      for (const word of ['first word', long + 'second word', long + 'third word', 'last word']) {
        await edit(page, word);
        // A tab that has not even taken the text yet can be ended with it.
        await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve); }));
        page = await LEAVE['closing the tab'](session, page, tool);
        await says(page, /^Restored|newer changes/);
        // On a busy computer the new tab can be there before the old one has closed. Then the last state is a project of its own.
        if ((await shown(page)) !== word) {
          await says(page, /newer changes/);
          await page.waitForSelector('.earlier-projects:not([hidden])');
          await page.locator('.earlier-projects .text-button').first().click();
          await page.waitForFunction(() => !/newer changes/.test(document.querySelector('#tool-widget [role=status]').textContent));
        }
        assert.equal((await shown(page)).slice(-40), word.slice(-40));
      }
      await settled(page, studio);
      assert.deepEqual(await leftHere(page), []);
    },
  })),
  {
    tool: 'document-suite',
    name: 'a logo that was chosen this moment is there after the tab was closed',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('document-suite');
      await setField(page, '[data-doc-title]', 'Příliš “long” 名前');
      await picker(page, '[data-logo-image]').setInputFiles(await picture(page, 'logo.png', '#c00000', 200, 100));
      await page.waitForFunction(() => document.querySelector('[data-logo-image]').files.length === 1);
      await wait(20);
      page = await LEAVE['closing the tab'](session, page, 'document-suite');
      await says(page, /^Restored your autosaved document\.$/);
      assert.equal(await page.locator('[data-doc-title]').first().inputValue(), 'Příliš “long” 名前');
      await page.waitForFunction(() => document.querySelector('[data-logo-image]').files[0]?.name === 'logo.png');
    },
  },
  {
    tool: 'image-editor',
    name: 'a picture that is too large to be kept while the tab closes is either there at the next visit, or the browser has asked',
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('image-editor');
      await page.mouse.click(5, 5);
      const file = await colored(page, 'large.png', '#00a000', 2600, 2000, true);
      await picker(page, '[data-open]').setInputFiles(file);
      await page.waitForFunction(() => document.querySelector('[data-layer-name]')?.value === 'large');
      page = await CLOSE['the tab is closed with a question before'](session, page, 'image-editor');
      const hasAsked = session.log.some((line) => line.startsWith('dialog beforeunload'));
      await page.waitForSelector('#tool-widget :not([data-studio-wait]) > [role=status]', { state: 'attached' });
      if (!hasAsked) await says(page, /^Restored/);
      assert.ok(hasAsked || (await page.locator('[data-layer-name]').count()) === 1, await statusOf(page));
      // A moment later nobody is asked any more.
      if (await page.locator('[data-layer-name]').count() === 0) await picker(page, '[data-open]').setInputFiles(file);
      await settled(page, 'image');
      session.log.length = 0;
      page = await CLOSE['the tab is closed with a question before'](session, page, 'image-editor');
      await says(page, /^Restored/);
      assert.ok(!session.log.some((line) => line.startsWith('dialog beforeunload')), session.log.join());
    },
  },
  {
    tool: 'social-suite',
    name: 'a full localStorage keeps what it holds when a tab closes, and a new picture is kept or the browser asks',
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('social-suite');
      await page.mouse.click(5, 5);
      await page.evaluate(() => {
        localStorage.setItem('localkit:scratchpad', JSON.stringify('my notes'));
        for (let size = 1 << 20, index = 0; size >= 1; ) try { localStorage.setItem('filler' + index++, 'x'.repeat(size)); } catch { size >>= 1; }
      });
      const before = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => /^filler|scratchpad/.test(key)).map(([key, text]) => key + text.length).sort().join());
      await picker(page, '[data-subject]').setInputFiles(await picture(page, 'subject.png', '#0000c0', 700, 500));
      await says(page, /^Subject loaded/);
      page = await CLOSE['the tab is closed with a question before'](session, page, 'social-suite');
      assert.equal(await page.evaluate(() => Object.entries(localStorage).filter(([key]) => /^filler|scratchpad/.test(key)).map(([key, text]) => key + text.length).sort().join()), before);
      await page.waitForSelector('#tool-widget :not([data-studio-wait]) > [role=status]', { state: 'attached' });
      const hasAsked = session.log.some((line) => line.startsWith('dialog beforeunload'));
      // With room again, everything that was handed over comes back.
      await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('filler')) localStorage.removeItem(key); });
      await page.reload();
      await page.waitForSelector('#tool-widget :not([data-studio-wait]) > [role=status]', { state: 'attached' });
      if (!hasAsked) await says(page, /^Restored/);
    },
  },
  {
    tool: 'image-editor',
    name: 'a layer that was undone a moment after it was added stays away at the next visit',
    timeout: 60000,
    async run({ open }) {
      const session = await open({ plainHttp: true }), layers = (page) => page.locator('[data-layer-name]').evaluateAll((nodes) => nodes.map((node) => node.value));
      let page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'photo.png', '#00a000', 600, 400));
      await says(page, /^Loaded/);
      await settled(page, 'image');
      await page.locator('[data-add-image-file]').setInputFiles(await picture(page, 'added.png', '#c00000', 500, 300));
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
      // Long enough for Safari to have it, and shorter than the pause before everything is stored
      await wait(250);
      await page.keyboard.press('Control+z');
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 1);
      await settled(page, 'image');
      page = await LEAVE['closing the tab'](session, page, 'image-editor');
      await says(page, /^Restored/);
      assert.deepEqual(await layers(page), ['photo']);
    },
  },
  {
    tool: 'image-editor',
    name: 'what a closing Studio leaves makes room for other tools, although nobody opens a Studio again',
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('image-editor');
      await page.mouse.click(5, 5);
      await picker(page, '[data-open]').setInputFiles(await colored(page, 'photo.png', '#00a000', 1150, 1150, true));
      await page.waitForFunction(() => document.querySelector('[data-layer-name]')?.value === 'photo');
      await settled(page, 'image');
      await EDITS['image-editor'].edit(page);
      const next = await session.context.newPage(), closed = page.waitForEvent('close');
      await page.close({ runBeforeUnload: true });
      await closed;
      page = next;
      await page.goto(session.origin + '/#/tool/scratchpad');
      await page.waitForSelector('#tool-widget textarea');
      await until(async () => !(await leftHere(page)).length, 'localStorage should have its room again');
      await editor(page).evaluate((box) => { box.value = 'my notes '.repeat(150000); box.dispatchEvent(new InputEvent('input', { bubbles: true })); });
      await page.waitForFunction(() => localStorage.getItem('localkit:scratchpad')?.length > 1300000);
      assert.equal(await page.locator('#storage-notice').count(), 0);
      await page.goto(session.origin + '/#/tool/image-editor');
      await says(page, /^Restored/);
      await until(async () => /^2\d\d,\d{1,2},/.test(await page.evaluate(() => [...document.querySelector('#tool-widget canvas[data-stage]').getContext('2d').getImageData(517, 345, 1, 1).data].join())), 'the last stroke should be there');
    },
  },
  {
    tool: 'image-editor',
    name: 'a large picture is stored also while the browser clears its memory',
    timeout: 90000,
    async run({ open }) {
      // Firefox ends a worker that nothing refers to when it does that, and the picture was never stored.
      const session = await open({ plainHttp: true, init: () => { setInterval(() => { window.junk = Array.from({ length: 20000 }, () => ({ a: {} })); }, 30); } });
      const page = await session.openTool('image-editor');
      for (const name of ['first', 'second', 'third']) {
        await picker(page, '[data-open]').setInputFiles(await colored(page, name + '.png', '#00a000', 2600, 2000, true));
        await page.waitForFunction((text) => document.querySelector('[data-layer-name]')?.value === text, name);
        await page.waitForFunction((text) => Object.entries(localStorage).some(([key, value]) => key.startsWith('localkit:autosave-image') && value.includes(text)), name, { timeout: 25000 });
      }
    },
  },
  {
    tool: 'video-suite',
    name: 'erasing everything deletes the clips of a tab that is still open as soon as it closes, and says so',
    timeout: 90000,
    async run({ open, fixtures }) {
      const session = await open({ plainHttp: true }), buffer = await readFile(join(await fixtures(), 'video.mp4'));
      const first = await session.openTool('video-suite');
      await picker(first, '[data-add-clips]').setInputFiles({ name: 'one.mp4', mimeType: 'video/mp4', buffer });
      await says(first, /^Added/);
      await settled(first, 'video');
      const second = await session.context.newPage();
      second.on('dialog', (dialog) => dialog.accept());
      await second.goto(session.origin + '/#/settings');
      await second.locator('[data-action="erase"]').first().click();
      await second.waitForFunction(() => /The files that another tab still has open go when you close it/.test(document.body.textContent));
      const names = () => second.evaluate(async () => {
        const database = await new Promise((resolve) => { const request = indexedDB.open('localkit-files', 1); request.onsuccess = () => resolve(request.result); });
        const keys = await new Promise((resolve) => { const request = database.transaction('files').objectStore('files').getAllKeys(); request.onsuccess = () => resolve(request.result); });
        database.close();
        return [...keys, ...Object.keys(localStorage).filter((key) => /^localkit-(held|open|leaving|deleted)/.test(key))];
      });
      await second.waitForSelector('[data-action="erase"]');
      await first.close();
      await until(async () => !(await names()).length, 'nothing should be stored any more').catch(async (error) => assert.fail(`${error.message}: ${await names()}`));
    },
  },
  ...[true, false].map((plainHttp) => ({
    tool: 'video-suite',
    name: `the clips of a tab that stood still can be read and stored after another tab has deleted them${plainHttp ? ' over plain HTTP' : ''}`,
    timeout: 90000,
    async run({ open, fixtures }) {
      const session = await open({ plainHttp, init: `(${standsStill})(); (${countsTied})();` }), buffer = await readFile(join(await fixtures(), 'video.mp4'));
      const first = await session.openTool('video-suite'), clips = async (page) => (await page.locator('[data-clip] strong').allTextContents()).map((name) => name.slice(3, -4));
      await picker(first, '[data-add-clips]').setInputFiles(['one', 'two'].map((name) => ({ name: name + '.mp4', mimeType: 'video/mp4', buffer })));
      await says(first, /^Added/);
      await settled(first, 'video');
      // From now on this tab reads the stored files, not those from the disk.
      await first.reload();
      await says(first, /^Restored/);
      await settled(first, 'video');
      await first.evaluate(() => { window.isStill = true; });
      const second = await session.context.newPage();
      await second.goto(session.origin + '/#/tool/video-suite');
      await says(second, /^Restored/);
      assert.equal(Object.keys(await filesOf(second, 'video')).length, 2);
      await second.locator('[data-clip-del]').first().evaluate((node) => node.click());
      await settled(second, 'video');
      // Leaving the Studio ends Undo, so the file of the deleted clip goes: nothing lists it any more.
      await second.evaluate(() => { location.hash = '#/settings'; });
      await second.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith('localkit-open:main:video')) && JSON.parse(localStorage.getItem('localkit:autosave-video')).clips.length === 1);
      await second.waitForSelector('[data-action="storage-info"]');
      const listed = () => second.evaluate(async () => { document.querySelector('[data-action="storage-info"]').click(); await new Promise((resolve) => setTimeout(resolve, 300)); return document.querySelector('#storage-info').textContent; });
      await until(async () => /autosave-video · [^·]* and 1 file,/.test(await listed()), 'Settings should list one file of the project');
      // The first tab goes on. It gets a project of its own with both clips.
      await first.evaluate(() => { window.isStill = false; });
      await setField(first, '#tool-widget [data-volume]', '40');
      await says(first, /Another tab has changed the saved project/);
      await until(async () => (await descriptions(first, 'video2')).includes('one.mp4'), 'the first tab should store its own copy');
      assert.equal(await first.locator('#storage-notice').count(), 0);
      // In WebKit, such a file can be read only for as long as its first entry is there, and that one is about to go.
      if (inWebKit) assert.equal(await first.evaluate(() => window.tied), 0, 'files that are tied to another entry');
      await first.reload();
      await says(first, /^Restored/);
      assert.deepEqual(await clips(first), ['one', 'two']);
      const sizes = Object.values(await filesOf(first, 'video2'));
      assert.deepEqual(sizes, [buffer.length, buffer.length]);
      // Nobody holds the deleted file any more.
      const names = () => first.evaluate(async () => {
        const database = await new Promise((resolve) => { const request = indexedDB.open('localkit-files', 1); request.onsuccess = () => resolve(request.result); });
        const keys = await new Promise((resolve) => { const request = database.transaction('files').objectStore('files').getAllKeys(); request.onsuccess = () => resolve(request.result); });
        database.close();
        if (navigator.storage?.getDirectory) for await (const name of (await navigator.storage.getDirectory()).keys()) keys.push(decodeURIComponent(name));
        return keys.filter((key) => /:video-clip-/.test(key));
      });
      await until(async () => (await names()).length === 1, 'the content of the deleted clip should be gone');
    },
  })),
];
