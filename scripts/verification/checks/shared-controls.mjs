// Behaviour that the Studios, the widgets and the app share: keyboard, dialogs and menus, names shown
// as text, file pickers, copying, and what is left behind when a page is left.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pasted } from '../browser.mjs';
import { onMac } from '../other-browsers.mjs';

const STUDIOS = ['image-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite', 'vault-suite'];
const status = page => page.locator('#tool-widget [role=status]').first().textContent();
const pressed = (page, selector) => page.locator(selector).getAttribute('aria-pressed');
const menu = async (page, name, action) => {
  await page.click(`#tool-widget [data-menu="${name}"]`);
  await page.click(`#tool-widget [data-menu-action="${action}"]`);
};
const sourceFile = (name, buffer, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(buffer) });

// Chooses a file the way the browser's own dialog does: choosing the file that the input still holds
// reports nothing. (setInputFiles reports a change every time.)
async function choose(session, selector, path) {
  const cdp = await session.context.newCDPSession(session.page);
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  await cdp.detach();
}
async function inFolder(use) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-shared-'));
  try { await use(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}
// Puts a file into Your Files the way a tool's result gets there: by its download link.
async function toLibrary(session, path, name, type) {
  const page = await session.openTool('json-formatter');
  await page.evaluate(async ({ bytes, name, type }) => {
    const blob = new Blob([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))], { type });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.querySelector('#main').append(link);
    link.click();
  }, { bytes: (await readFile(path)).toString('base64'), name, type });
  await page.waitForFunction(name => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').some(row => row.name === name), name);
}
async function openFromLibrary(page, tool) {
  await page.evaluate(() => { location.hash = '#/gallery'; });
  await page.click('[data-action="lib-open-with"]');
  await page.click(`[data-lib-target="${tool}"]`);
  await page.waitForFunction(() => window.sent > 0);
}
const countHandovers = () => {
  window.sent = 0;
  document.addEventListener('change', event => { if (event.target.matches?.('#tool-widget input[type=file]')) window.sent++; }, true);
};
// The file links that the page holds, in window.links.
const countLinks = () => {
  const links = window.links = new Map();
  const make = URL.createObjectURL, drop = URL.revokeObjectURL;
  URL.createObjectURL = value => { const url = make.call(URL, value); links.set(url, value.name || value.type || value.constructor.name); return url; };
  URL.revokeObjectURL = url => { links.delete(url); drop.call(URL, url); };
};
const leave = async page => {
  await page.evaluate(() => { location.hash = '#/about'; });
  await page.waitForSelector('#tool-widget', { state: 'detached' });
  await page.waitForTimeout(500);
};
const enter = async (page, tool) => {
  await page.evaluate(tool => { location.hash = '#/tool/' + tool; }, tool);
  await page.waitForSelector('#tool-widget [data-menu]');
};
const autosaved = (page, key) => page.waitForFunction(key => Object.keys(localStorage).some(name => name.includes(key)), key);
async function makeVault(page) {
  await menu(page, 'File', 'create');
  await page.fill('[data-new-label]', 'Mine');
  await page.fill('[data-new-master]', 'correct horse');
  await page.fill('[data-confirm-master]', 'correct horse');
  await page.click('[data-create]');
  await page.waitForSelector('[data-add-entry]:visible');
}

// Holds back every file named slow… until window.finishSlow(), as if it were a large photo or document.
const slowFiles = () => {
  const make = window.createImageBitmap, read = Blob.prototype.arrayBuffer;
  const wait = new Promise(resolve => { window.finishSlow = resolve; });
  window.createImageBitmap = async (source, ...rest) => {
    if (/^slow/.test(source?.name)) await wait;
    return make.call(window, source, ...rest);
  };
  Blob.prototype.arrayBuffer = async function () {
    if (/^slow/.test(this.name)) await wait;
    return read.call(this);
  };
};
const finishSlow = async page => { await page.evaluate(() => window.finishSlow()); await calm(page); };
// Waits until the page has nothing to do any more, for what must not happen. On a slow computer this takes longer.
const calm = async page => {
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(100);
    await page.evaluate(() => new Promise(done => (window.requestIdleCallback || setTimeout)(done)));
  }
};
const named = async (path, name) => sourceFile(name, await readFile(path), 'image/png');
const canvasIs = (page, width) => page.waitForFunction(width => document.querySelector('canvas[data-stage]').width === width, width);
const layerNames = page => page.locator('[data-layer-name]').evaluateAll(fields => fields.map(field => field.value));
const says = (page, pattern) => page.waitForFunction(source => new RegExp(source).test(document.querySelector('#tool-widget [role=status]').textContent), pattern.source)
  .catch(async () => assert.fail(`The status line says "${await status(page)}" instead of ${pattern}`));
async function paint(page, whilePressed) {
  await page.click('[data-tool="brush"]');
  const box = await page.locator('canvas[data-stage]').boundingBox();
  await page.mouse.move(box.x + 50, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 60, { steps: 3 });
  await whilePressed?.();
  await page.mouse.move(box.x + 160, box.y + 90, { steps: 3 });
  await page.mouse.up();
}
// 384×256 pixels, from red at the top to blue at the bottom.
const HEIC = Buffer.from('AAAAGGZ0eXBoZWl4AAAAAG1pZjFoZWl4AAABQm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAImlsb2MAAAAAREAAAQABAAAAAAFiAAEAAAAAAAAApgAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAADnBpdG0AAAAAAAEAAADCaXBycAAAAKRpcGNvAAAAeGh2Y0MBBAgAAACZuAAAAAA88AD8/fz8AAAPA2AAAQAXQAEMAf//BAgAAAMAmbgAAAMAADy6AkBhAAEALEIBAQQIAAADAJm4AAADAAA8oAwIBARSlupJKa5uAhoMCAAAAwDIAAADAAhAYgABAAdEAcFysGJAAAAAFGlzcGUAAAAAAAABgAAAAQAAAAAQcGl4aQAAAAADDAwMAAAAFmlwbWEAAAAAAAAAAQABA4ECAwAAAK5tZGF0AAAAoigBrxMhrY4Y5TIFJ/gppn5lK3e+BP69sMVcD7SJkUHyNH8nCohxgFXQmY0UFAwQIQMoBFQxIKkpyVS6dTmHYpqgpZ+UlV0DVZXpRLr0o3nlNlXAD5AegACQgKDhTnFMmPxlVSY9jOQL6ZLpUFZfEtVkoGoAnQAAAwAABYSdyJtd5WtVt+l+3A/Bn1cJuuA3szFXu6FVSRv4AAADAAADAAABLwA==', 'base64');

const oneKey = [
  // Studio, key, what shows that it worked
  ['image-editor', 'b', '[data-tool="brush"]'],
  ['pdf-suite', 'd', '[data-pdf-tool="draw"]'],
  ['video-suite', 'c', '[data-video-tool="crop"]'],
  ['audio-suite', 'e', '[data-audio-tool="eq"]'],
  ['text-suite', 'Control+f', '[data-text-tool="find"]'],
  ['vector-suite', 'e', '[data-vector-tool="ellipse"]'],
  ['social-suite', 't', '[data-social-tool="text"]'],
];

// A TIFF file with these gray pages. `inner` is a picture that only the first page names, as in camera files.
function grayTiff(pages, inner) {
  const chunks = [Buffer.from('II*\0\0\0\0\0', 'latin1')];
  let at = 8, next = 0;
  const add = (bytes) => { chunks.push(bytes); at += bytes.length; return at - bytes.length; };
  const page = ({ width, height, pixel = [128], tags }, following, more) => {
    const place = add(Buffer.concat(Array(width * height).fill(Buffer.from(pixel))));
    const list = Object.entries({ 256: width, 257: height, 258: pixel.length * 8, 259: 1, 262: 1, 273: place, 277: 1, 278: height, 279: width * height * pixel.length, ...tags, ...more });
    const bytes = Buffer.alloc(6 + list.length * 12);
    bytes.writeUInt16LE(list.length);
    list.forEach(([tag, value], i) => {
      const from = 2 + i * 12;
      bytes.writeUInt16LE(Number(tag), from);
      bytes.writeUInt16LE(4, from + 2);
      bytes.writeUInt32LE(1, from + 4);
      bytes.writeUInt32LE(value, from + 8);
    });
    bytes.writeUInt32LE(following, bytes.length - 4);
    return add(bytes);
  };
  const more = inner && { 330: page(inner, 0) };
  for (let i = pages.length - 1; i >= 0; i--) next = page(pages[i], next, i ? undefined : more);
  chunks[0].writeUInt32LE(next, 4);
  return Buffer.concat(chunks);
}

export const checks = [
  {
    tool: 'vector-suite',
    name: 'LK-052 R chooses the rectangle in Vector Studio and does not open a random tool',
    async run({ open }) {
      const session = await open();
      for (const [id, tool] of [['vector-suite', '[data-vector-tool="rect"]'], ['pdf-suite', '[data-pdf-tool="highlight"]']]) {
        const page = await session.openTool(id);
        await page.click('[data-menu="Help"]');
        await page.keyboard.press('Escape');
        await page.evaluate(() => document.activeElement.blur());
        await page.keyboard.press('r');
        await page.waitForTimeout(200);
        assert.match(page.url(), new RegExp(`#/tool/${id}$`));
        assert.equal(await pressed(page, tool), 'true');
      }
    },
  },
  {
    tool: 'keyboard-tester',
    name: 'LK-052 single letters stay on the page in widgets, games and forms, and still work on lists',
    async run({ open }) {
      const session = await open();
      for (const id of ['keyboard-tester', 'snake-game', 'voice-recorder', 'image-editor']) {
        const page = await session.openTool(id);
        await page.keyboard.press('r');
        await page.waitForTimeout(150);
        assert.match(page.url(), new RegExp(`#/tool/${id}$`));
      }
      let page = await session.openTool('keyboard-tester');
      await page.keyboard.press('?');
      assert.equal(await page.locator('#tool-widget .clock-face').textContent(), '?');
      assert.equal(await page.locator('#shortcuts-dialog').evaluate(dialog => dialog.open), false, '? belongs to the Keyboard Tester');
      page = await session.openTool('json-formatter');
      await page.focus('#run');
      await page.keyboard.press('r');
      await page.waitForTimeout(150);
      assert.match(page.url(), /#\/tool\/json-formatter$/);
      await page.goto(session.origin + '/#/browse');
      await page.waitForSelector('.tool-card');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('r');
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-052 Ctrl+K in the editor of Text Studio makes a link and does not open the search as well',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      const editor = page.locator('#tool-widget textarea').first();
      await editor.fill('see here');
      await editor.selectText();
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(150);
      assert.match(await editor.inputValue(), /\[see here\]\(/);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await page.click('[data-text-tool="find"]');
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Control+k');
      assert.equal(await page.locator('dialog[open]').count(), 1, 'outside the editor it is the search');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-052 the list of shortcuts shows the keys of the Studio on the page',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vector-suite');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('?');
      const text = await page.locator('#shortcuts-dialog').innerText();
      assert.match(text, /In this Studio/);
      assert.match(text, /R\s+Rectangle/);
      await page.keyboard.press('Escape');
      await menu(page, 'Help', 'shortcuts');
      assert.match(await status(page), /R Rectangle.*(?:Ctrl\+|⌘\+?)Z Undo/);
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-096 Ctrl+B and Ctrl+I in Text Studio format while the editor is visible, and change nothing in preview and diff',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      const editor = page.locator('#tool-widget textarea').first();
      for (const [mode, text] of [['preview', 'hello'], ['diff', 'hello'], ['split', 'hello***bold text***'], ['edit', 'hello***bold text***']]) {
        await menu(page, 'View', 'mode:edit');
        await editor.fill('hello');
        await menu(page, 'View', 'mode:' + mode);
        await page.evaluate(() => document.activeElement.blur());
        await page.keyboard.press('Control+b');
        await page.keyboard.press('Control+i');
        assert.equal(await editor.inputValue(), text, mode);
      }
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-096 Ctrl+Z and tool keys work after drawing on the canvas in Vector Studio',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vector-suite');
      await page.click('[data-vector-tool="rect"]');
      const box = await page.locator('canvas[data-stage]').boundingBox();
      await page.mouse.move(box.x + 60, box.y + 60);
      await page.mouse.down();
      await page.mouse.move(box.x + 160, box.y + 140, { steps: 4 });
      await page.mouse.up();
      assert.ok(await page.evaluate(() => document.activeElement.matches('canvas[data-stage]')), 'a click on the canvas moves the focus there');
      await page.keyboard.press('Control+z');
      assert.match(await status(page), /^Undo/);
      await page.keyboard.press('Control+Shift+Z');
      assert.match(await status(page), /^Redo/);
      await page.keyboard.press('e');
      assert.equal(await pressed(page, '[data-vector-tool="ellipse"]'), 'true');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-096 Ctrl+Z works after a brush stroke in the Image Editor',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(join(await fixtures(), 'chart.png'));
      await page.waitForFunction(() => /384/.test(document.querySelector('#tool-widget').innerText));
      await page.click('[data-tool="brush"]');
      const box = await page.locator('canvas[data-stage]').boundingBox();
      await page.mouse.move(box.x + 50, box.y + 50);
      await page.mouse.down();
      await page.mouse.move(box.x + 120, box.y + 90, { steps: 4 });
      await page.mouse.up();
      assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
      const painted = await page.evaluate(() => document.querySelector('canvas[data-stage]').toDataURL());
      await page.keyboard.press('Control+z');
      await page.waitForFunction(before => document.querySelector('canvas[data-stage]').toDataURL() !== before, painted);
      await page.keyboard.press('v');
      assert.equal(await pressed(page, '[data-tool="move"]'), 'true');
    },
  },
  ...oneKey.map(([tool, key, control]) => ({
    tool,
    name: `LK-096 ${key} works in ${tool} while the page itself has the focus`,
    async run({ open }) {
      const session = await open();
      const page = await session.openTool(tool);
      await page.evaluate(() => document.querySelector('#main').focus());
      await page.keyboard.press(key);
      await page.waitForFunction(selector => document.querySelector(selector).getAttribute('aria-pressed') === 'true', control);
    },
  })),
  {
    tool: 'data-suite',
    name: 'LK-096 Ctrl+Z undoes in Data and Document Studio while the page itself has the focus',
    async run({ open }) {
      const session = await open();
      let page = await session.openTool('data-suite');
      await page.click('[data-menu="Edit"]');
      await page.keyboard.press('Escape');
      const rows = () => page.locator('#tool-widget [data-cell-c="0"]').count();
      const before = await rows();
      await menu(page, 'File', 'add-row');
      assert.equal(await rows(), before + 1);
      await page.evaluate(() => document.querySelector('#main').focus());
      await page.keyboard.press('Control+z');
      assert.equal(await rows(), before);
      page = await session.openTool('document-suite');
      const items = () => page.locator('[data-item-row]').count();
      const first = await items();
      await page.click('[data-add-item]');
      assert.equal(await items(), first + 1);
      await page.evaluate(() => document.querySelector('#main').focus());
      await page.keyboard.press('Control+z');
      assert.equal(await items(), first);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-096 shortcuts stay quiet while the user types, chooses from a list or uses a dialog',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vector-suite');
      await page.click('[data-vector-tool="rect"]');
      const box = await page.locator('canvas[data-stage]').boundingBox();
      await page.mouse.move(box.x + 60, box.y + 60);
      await page.mouse.down();
      await page.mouse.move(box.x + 160, box.y + 140, { steps: 4 });
      await page.mouse.up();
      await page.click('[data-vector-tool="select"]');
      await page.keyboard.press('Control+v');
      assert.equal(await pressed(page, '[data-vector-tool="select"]'), 'true', 'Ctrl+V is no tool key');
      await page.click('[data-vector-tool="rect"]');
      await page.keyboard.press('Control+v');
      assert.equal(await pressed(page, '[data-vector-tool="rect"]'), 'true', 'Ctrl+V is no tool key');
      await menu(page, 'File', 'create');
      await page.waitForSelector('[data-create-name]:visible');
      await page.evaluate(() => document.querySelector('[data-create-dialog] [role=dialog]').focus());
      await page.keyboard.press('e');
      assert.equal(await pressed(page, '[data-vector-tool="rect"]'), 'true', 'a dialog is open');
      await page.fill('[data-create-name]', '');
      await page.keyboard.type('evt');
      assert.equal(await page.inputValue('[data-create-name]'), 'evt');
      await page.keyboard.press('Escape');
      // Backspace on something outside the Studio leaves the selected shape alone.
      await page.evaluate(() => { const link = document.createElement('a'); link.href = '#/'; link.id = 'outside'; link.textContent = 'x'; document.body.append(link); link.focus(); });
      // The WebKit of Playwright on a Mac goes back a page with this key. Safari does not.
      await page.keyboard.press(onMac ? 'Delete' : 'Backspace');
      await page.evaluate(() => document.querySelector('#main').focus());
      await page.keyboard.press('Control+z');
      assert.match(await status(page), /Undo: Draw/);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-096 in the adjustments dialog of the Image Editor Ctrl+Z undoes, and single letters choose no tool',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      const pixel = () => page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-stage]');
        return [...canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data].join();
      });
      await page.locator('[data-open]').setInputFiles(join(await fixtures(), 'chart.png'));
      await page.waitForFunction(() => document.querySelector('canvas[data-stage]').width === 384);
      await page.waitForTimeout(300);
      const before = await pixel();
      const tool = await page.locator('[data-tool][aria-pressed="true"]').getAttribute('data-tool');
      await page.locator('#tool-widget [data-menu-action]', { hasText: 'Adjustments…' }).first().evaluate(item => { item.closest('.menu').querySelector('[data-menu]').click(); item.click(); });
      const dialog = page.locator('#tool-widget [role=dialog]:visible');
      await dialog.locator('input[type=range]').first().focus();
      for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
      await dialog.locator('button', { hasText: 'Apply adjustments' }).click();
      await page.waitForFunction(() => /applied/i.test(document.querySelector('#tool-widget [role=status]').textContent));
      const changed = await pixel();
      assert.notEqual(changed, before);
      await page.keyboard.press('Control+z');
      assert.match(await status(page), /^Undo:/);
      assert.equal(await pixel(), before);
      await page.keyboard.press('Control+y');
      assert.equal(await pixel(), changed);
      await page.keyboard.press('b');
      assert.equal(await page.locator('[data-tool][aria-pressed="true"]').getAttribute('data-tool'), tool);
      assert.equal(await dialog.count(), 1, 'the dialog stays open');
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-096 in the fields of Document Studio Ctrl+Z takes back typed text first, then the last change',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      const date = page.locator('[data-date]'), quantity = page.locator('[data-item-qty="0"]'), rows = page.locator('[data-item-row]'), text = page.locator('[data-item-desc="0"]');
      const day = await date.inputValue();
      await date.focus();
      await page.keyboard.press('ArrowUp');
      assert.notEqual(await date.inputValue(), day);
      await page.keyboard.press('Control+z');
      assert.equal(await date.inputValue(), day, 'a date changed with the arrow keys');
      await quantity.focus();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      assert.equal(await quantity.inputValue(), '3');
      await page.keyboard.press('Control+z');
      assert.equal(await quantity.inputValue(), '1', 'a number changed with the arrow keys');
      const count = await rows.count(), written = await text.inputValue();
      await page.click('[data-add-item]');
      await text.click();
      await page.keyboard.press('End');
      await page.keyboard.type('xy');
      await page.keyboard.press('Control+z');
      assert.deepEqual([await text.inputValue(), await rows.count()], [written, count + 1], 'only the typed text is gone');
      await page.keyboard.press('Control+y');
      assert.equal(await text.inputValue(), written + 'xy');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+z');
      assert.deepEqual([await text.inputValue(), await rows.count()], [written, count], 'then the added item');
      await page.keyboard.press('Control+y');
      assert.equal(await rows.count(), count + 1);
    },
  },
  {
    tool: 'snake-game',
    name: 'games leave Ctrl+S, Ctrl+A and Ctrl+D to the browser, and still move with the letters',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('snake-game');
      const taken = ctrlKey => page.evaluate(ctrlKey => ['s', 'a', 'd'].map(key => !document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }))), ctrlKey);
      assert.deepEqual(await taken(true), [false, false, false]);
      assert.deepEqual(await taken(false), [true, true, true]);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-830 Space presses the focused button in Audio and Video Studio',
    async run({ open }) {
      const session = await open();
      for (const id of ['audio-suite', 'video-suite']) {
        const page = await session.openTool(id);
        await page.focus('[data-menu="File"]');
        await page.keyboard.press('Space');
        assert.equal(await page.locator('[data-menu-action="create"]').isVisible(), true, id);
        await page.focus('[data-menu-action="create"]');
        await page.keyboard.press('Space');
        assert.equal(await page.locator('[data-create-name]').isVisible(), true, id);
      }
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-830 Space still starts and stops playback when no button has the focus',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('audio-suite');
      await page.locator('[data-add-tracks]').setInputFiles(join(await fixtures(), 'tone.wav'));
      await page.waitForSelector('[data-track-row]');
      await page.click('.track-head small');
      await page.keyboard.press('Space');
      await page.waitForFunction(() => /Playing/.test(document.querySelector('#tool-widget [role=status]').textContent));
    },
  },
  ...STUDIOS.map(tool => ({
    tool,
    name: `LK-296 dialogs and menus of ${tool} close with Escape and keep the Tab key inside`,
    async run({ open }) {
      const session = await open({ plainTab: true });
      const page = await session.openTool(tool);
      const list = page.locator('#tool-widget .menu-list').first();
      const head = page.locator('#tool-widget [data-menu]').first();
      await head.click();
      assert.equal(await list.isVisible(), true);
      assert.equal(await head.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await list.isVisible(), false, 'Escape closes the menu');
      assert.equal(await head.getAttribute('aria-expanded'), 'false');
      assert.equal(await head.evaluate(node => node === document.activeElement), true, 'the focus is back on the menu button');
      await page.keyboard.press('ArrowDown');
      // Data Studio has 'New workbook' above it, which opens no dialog.
      for (const [i, entry] of (tool === 'data-suite' ? ['new-book', 'create'] : ['create']).entries()) {
        if (i) await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.menuAction), entry, i ? 'the down arrow goes on' : 'the down arrow opens the menu');
      }
      await page.keyboard.press('Enter');
      const dialog = page.locator('#tool-widget [role=dialog]:visible');
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('aria-modal'), 'true');
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press(key);
          assert.equal(await dialog.evaluate(node => node.contains(document.activeElement) && node !== document.activeElement), true, `${key} ${i + 1} left the dialog`);
        }
      }
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#tool-widget [role=dialog]:visible').count(), 0, 'Escape closes the dialog');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.menu), 'File', 'the focus is back where it was');
      assert.match(page.url(), new RegExp(`#/tool/${tool}$`));
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-296 the settings dialogs of the Studios close with Escape too',
    async run({ open }) {
      const session = await open();
      const more = [['image-editor', 'File', 'canvas-size'], ['image-editor', 'File', 'export'], ['image-editor', 'Adjustment', 'adjustments'],
        ['pdf-suite', 'File', 'doc-settings'], ['data-suite', 'File', 'doc-panel'], ['video-suite', 'File', 'exp-settings'], ['audio-suite', 'File', 'mix-settings'],
        ['text-suite', 'File', 'doc-panel'], ['vector-suite', 'File', 'exp-settings'], ['document-suite', 'Export', 'doc-settings']];
      for (const [id, name, action] of more) {
        const page = await session.openTool(id);
        if (!(await page.locator(`[data-menu="${name}"]`).count())) throw new Error(`${id} has no ${name} menu`);
        const holder = await page.locator(`[data-menu-action="${action}"]`).evaluate(node => node.closest('.menu').querySelector('[data-menu]').dataset.menu);
        await menu(page, holder, action);
        await page.locator('#tool-widget [role=dialog]:visible').waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#tool-widget [role=dialog]:visible').count(), 0, `${id} ${action}`);
      }
      const page = await session.openTool('vault-suite');
      await makeVault(page);
      await menu(page, 'Vault', 'change-pw');
      await page.locator('[data-change-new]').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#tool-widget [role=dialog]:visible').count(), 0, 'vault-suite change-pw');
    },
  },
  {
    tool: 'home',
    name: 'LK-296 the camera window of the home page closes with Escape, keeps Tab inside and turns the camera off',
    async run({ open }) {
      const session = await open({ init: () => {
        const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async options => (window.camera = await ask(options));
      } });
      const { page } = session;
      await page.goto(session.origin + '/#/');
      await page.click('[data-action="camera-intake"]');
      const dialog = page.locator('.camera-intake');
      await dialog.waitFor();
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Tab');
        assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
      }
      await page.keyboard.press('r');
      assert.match(page.url(), /#\/$/, 'a dialog is open');
      await page.keyboard.press('Escape');
      assert.equal(await dialog.count(), 0);
      assert.deepEqual(await page.evaluate(() => window.camera.getTracks().map(track => track.readyState)), ['ended']);
      await page.click('[data-action="camera-intake"]');
      await dialog.waitFor();
      await page.evaluate(() => { location.hash = '#/browse'; });
      await page.waitForSelector('.tool-card');
      assert.equal(await dialog.count(), 0, 'leaving the page closes it');
      await page.goto(session.origin + '/#/');
      await page.click('[data-action="camera-intake"]');
      await dialog.waitFor();
      await page.waitForFunction(() => document.querySelector('.camera-intake video').videoWidth > 0);
      await page.click('.camera-intake [data-capture]');
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
      assert.equal(await dialog.count(), 0);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-296 the menus of the GIF Editor close with Escape and with a press elsewhere in the editor',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('gif-editor');
      const list = page.locator('.gif-studio .menu-list').first();
      await page.click('[data-menu="File"]');
      await page.keyboard.press('Escape');
      assert.equal(await list.isVisible(), false);
      await page.click('[data-menu="File"]');
      assert.equal(await list.isVisible(), true);
      await page.click('.gif-frames-title');
      assert.equal(await list.isVisible(), false);
    },
  },
  ...[['audio-suite', 'tone.wav', 'audio/wav', '[data-track-row]'], ['video-suite', 'video.mp4', 'video/mp4', '[data-clip]'], ['social-suite', 'chart.png', 'image/png', null]].map(([tool, file, type, item]) => ({
    tool,
    name: `LK-135 a file from Your Files opens once in ${tool}`,
    async run({ open, fixtures }) {
      const session = await open({ init: countHandovers });
      const { page } = session;
      await toLibrary(session, join(await fixtures(), file), file, type);
      await openFromLibrary(page, tool);
      if (item) await page.waitForSelector(item);
      await page.waitForTimeout(1500);
      assert.equal(await page.evaluate(() => window.sent), 1, 'times the file was handed over');
      if (item) assert.equal(await page.locator(item).count(), 1);
    },
  })),
  ...[
    ['audio-suite', 'autosave-audio', '[data-add-tracks]', 'sound.wav', 'tone.wav', 'audio/wav', page => page.locator('[data-track-name]').evaluateAll(fields => fields.map(field => field.value)), ['sound', 'chosen']],
    ['video-suite', 'autosave-video', '[data-add-clips]', 'video.mp4', 'video.mp4', 'video/mp4', page => page.locator('[data-clip] strong').allTextContents(), ['1. video.mp4', '2. chosen.mp4']],
    ['social-suite', 'autosave-social', '[data-subject]', 'chart.png', 'green.png', 'image/png', page => page.evaluate(() => {
      const canvas = document.querySelector('canvas[data-stage]');
      const [red, green, blue] = canvas.getContext('2d').getImageData(canvas.width * 0.1, canvas.height / 2, 1, 1).data;
      return green > red + 60 && green > blue + 60 ? 'green' : [red, green, blue].join();
    }), 'green'],
    ['image-editor', 'autosave-image', '[data-open]', 'chart.png', 'green.png', 'image/png', layerNames, ['chosen']],
    ['pdf-suite', 'autosave-pdf', '[data-open]', 'sample.pdf', 'sample-form.pdf', 'application/pdf', page => page.evaluate(() => `${document.querySelectorAll('[data-page-grid] .page-card').length} page, ${document.querySelector('#tool-widget [role=status]').textContent}`), '1 page, Loaded chosen.pdf — 1 page.'],
  ].map(([tool, key, input, old, chosen, type, shown, expected]) => ({
    tool,
    name: `LK-135 a file from Your Files stays in ${tool} when the last session takes long to come back`,
    timeout: 60000,
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: countHandovers });
      const { page } = session;
      await toLibrary(session, join(folder, chosen), 'chosen' + chosen.slice(chosen.lastIndexOf('.')), type);
      await session.openTool(tool);
      await page.locator(input).setInputFiles(join(folder, old));
      await autosaved(page, key);
      await page.evaluate(() => {
        window.sent = 0;
        window.reads = 0;
        const read = FileSystemFileHandle.prototype.getFile;
        FileSystemFileHandle.prototype.getFile = async function (...args) {
          window.reads++;
          await new Promise(resolve => setTimeout(resolve, 1200));
          return read.apply(this, args).finally(() => { window.reads--; });
        };
      });
      await openFromLibrary(page, tool);
      for (let i = 0; i < 240 && !isDeepStrictEqual(await shown(page), expected); i++) await page.waitForTimeout(250);
      // The old session must not replace it later either.
      await page.waitForFunction(() => window.reads === 0);
      await calm(page);
      assert.deepEqual(await shown(page), expected);
      assert.equal(await page.evaluate(() => window.sent), 1, 'times the file was handed over');
    },
  })),
  {
    tool: 'vault-suite',
    name: 'LK-091 passwords, notes and names in the Vault keep & and < through locking and later edits',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vault-suite');
      await makeVault(page);
      await page.click('[data-add-entry]');
      const field = name => page.locator(`[data-entry] [data-f="${name}"]`).first();
      const values = {
        title: 'Bank <main> login', username: 'a&lt;b', password: 'a&amp;b&#49!c', url: 'https://x/?a=1&copy=2',
        category: 'R&amp;D "x"', totpSecret: 'JBSWY3DPEHPK3PXP', notes: '\nhttps://x/?a=1&region=us-east-1&copy=2 </textarea><b>x',
      };
      // Leaving the field stores the vault, encrypted, which takes a moment.
      const change = async (name, value) => {
        const stored = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.endsWith('vault-suite-blob'))?.[1]);
        const before = await stored();
        await field(name).fill(value);
        await field(name).blur();
        for (let i = 0; await stored() === before; i++) { assert.ok(i < 1200, `${name} is not stored`); await page.waitForTimeout(50); }
      };
      for (const [name, value] of Object.entries(values)) await change(name, value);
      for (let round = 0; round < 2; round++) {
        await menu(page, 'File', 'lock');
        await page.fill('[data-master]', 'correct horse');
        await page.click('[data-unlock]');
        await field('title').waitFor();
        for (const [name, value] of Object.entries(values)) assert.equal(await field(name).inputValue(), value, name);
        // An edit of the notes stores exactly what is shown, plus the edit.
        values.notes += '!';
        await change('notes', values.notes);
      }
      await page.click('[data-totp-refresh]', { force: true }).catch(() => {});
      await page.waitForFunction(() => document.querySelector('.totp-row strong')?.textContent === 'Bank <main> login');
      await page.locator('[data-add-file]').setInputFiles(sourceFile('plan <b>v2</b> &amp; x.txt', 'x'));
      await page.waitForFunction(() => document.querySelector('#tool-widget').textContent.includes('plan <b>v2</b> &amp; x.txt'));
    },
  },
  {
    tool: 'data-suite',
    name: 'LK-091 cells, headers, sheet names and lists in Data Studio show & and < as typed',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('data-suite');
      await page.locator('[data-open]').setInputFiles(sourceFile('a&amp;b.csv', 'R&amp;D <b>,x&copy=1\na&amp;b,<i>1</i>\nc&lt;d,2\n', 'text/csv'));
      await page.waitForFunction(() => document.querySelector('[data-cell-r="0"][data-cell-c="0"]')?.value.startsWith('a&'));
      const cell = (r, c) => page.locator(`[data-cell-r="${r}"][data-cell-c="${c}"]`).inputValue();
      assert.equal(await cell(0, 0), 'a&amp;b');
      assert.equal(await cell(0, 1), '<i>1</i>');
      assert.equal(await cell(1, 0), 'c&lt;d');
      const shown = await page.evaluate(() => ({
        inputs: [...document.querySelectorAll('#tool-widget thead input')].map(node => node.value),
        options: [...document.querySelectorAll('#tool-widget select option')].map(node => node.textContent),
        markup: document.querySelectorAll('#tool-widget b, #tool-widget i').length,
      }));
      const text = [...shown.inputs, ...shown.options].join('\n');
      assert.match(text, /R&amp;D <b>/);
      assert.match(text, /x&copy=1/);
      assert.equal(shown.markup, 0);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-091 item descriptions in Document Studio keep & after other items change',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      await page.fill('[data-item-desc="0"]', 'Bolts 1/4&quot; &amp; nuts <M6>');
      await page.click('[data-add-item]');
      assert.equal(await page.inputValue('[data-item-desc="0"]'), 'Bolts 1/4&quot; &amp; nuts <M6>');
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-091 headings with & and < appear as written in the outline of Text Studio',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      await page.locator('#tool-widget textarea').first().fill('# R&amp;D <b>plan</b>\n\ntext\n');
      await page.waitForSelector('[data-outline-line]');
      assert.equal(await page.locator('[data-outline-line]').first().textContent(), 'H1 · R&amp;D <b>plan</b>');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-292 text and names with & and < appear as typed in Vector Studio, and the export keeps them',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vector-suite');
      const source = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="10" y="50" font-size="20" fill="#ff0000">A&lt;B &amp;amp; sale</text></svg>';
      await page.locator('[data-open]').setInputFiles(sourceFile('a.svg', source, 'image/svg+xml'));
      await page.waitForFunction(() => /A<B/.test([...document.querySelectorAll('#tool-widget input')].map(node => node.value).join(' ') + document.querySelector('#tool-widget').textContent));
      const row = page.locator('#tool-widget [data-el-row], #tool-widget .layer-row').first();
      await row.click();
      const values = await page.locator('#tool-widget input[type=text]').evaluateAll(nodes => nodes.map(node => node.value));
      assert.ok(values.includes('A<B &amp; sale'), JSON.stringify(values));
      assert.equal(await page.locator('#tool-widget .dock-sub b, #tool-widget b').count(), 0);
      await page.locator('#tool-widget input[type=text]').evaluateAll(nodes => {
        const name = nodes.find(node => /name/i.test(node.getAttribute('aria-label') || Object.keys(node.dataset).join()));
        name.value = 'x"><b>bold</b> &amp;'; name.dispatchEvent(new Event('input', { bubbles: true })); name.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await page.locator('#tool-widget [data-el-row], #tool-widget .layer-row').first().click();
      assert.equal(await page.locator('#tool-widget b').count(), 0, 'a name is no markup');
      assert.match(await page.locator('#tool-widget').innerHTML(), /x"&gt;|x&quot;/);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-292 layer names with markup appear as text in the Image Editor',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      const name = 'plan <b>v2</b> <i class=inj>x &amp; y';
      await page.locator('[data-open]').setInputFiles(sourceFile(name + '.png', await readFile(join(await fixtures(), 'chart.png')), 'image/png'));
      await page.waitForFunction(() => /384/.test(document.querySelector('#tool-widget').innerText));
      await page.locator('[data-add-image-file]').setInputFiles(sourceFile(name + '.png', await readFile(join(await fixtures(), 'green.png')), 'image/png'));
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
      assert.deepEqual(await page.locator('[data-layer-name]').evaluateAll(nodes => [...new Set(nodes.map(node => node.value))]), [name]);
      assert.equal(await page.locator('#tool-widget b, #tool-widget i.inj').count(), 0);
      assert.ok((await page.locator('#tool-widget').innerText()).includes('plan <b>v2</b>'), 'the properties heading shows the name');
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-292 headlines with quotes, & and < stay as typed in Social Studio',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('social-suite');
      const field = page.locator('#tool-widget [data-text-str], #tool-widget input[type=text]').first();
      const value = 'A<B "sale" &amp; more';
      const selector = await field.evaluate(node => `#tool-widget [${node.getAttributeNames().find(name => name.startsWith('data-'))}]`);
      await field.fill(value);
      await field.dispatchEvent('change');
      await menu(page, 'Edit', 'add-text').catch(() => menu(page, 'Design', 'add-text'));
      assert.equal(await page.locator(selector).first().inputValue(), value);
    },
  },
  {
    tool: 'browse',
    name: 'LK-292 the name of a collection appears whole in the hint of its filter field',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      const name = 'My "PDF" & <b>x</b> set';
      await session.openTool('json-formatter');
      await page.click('[data-star="json-formatter"]');
      await page.goto(session.origin + '/#/');
      await page.fill('[data-collection-name]:is(input)', name);
      await page.click('[data-action="create-collection"]');
      await page.locator('.collection-row a').first().click();
      const field = page.locator('#catalog-filter');
      await field.waitFor();
      assert.equal(await field.getAttribute('placeholder'), `Filter ${name.toLowerCase()}…`);
      assert.equal(await page.locator('.tool-card').count(), 1);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-823 file names with quotes and tags stay text in Audio and Video Studio',
    async run({ open, fixtures }) {
      const session = await open();
      let page = await session.openTool('audio-suite');
      const sound = 'Live 12" mix"><img src=x> & take';
      await page.locator('[data-add-tracks]').setInputFiles(sourceFile(sound + '.wav', await readFile(join(await fixtures(), 'tone.wav')), 'audio/wav'));
      await page.waitForSelector('[data-track-row]');
      assert.ok((await page.inputValue('[data-track-name="0"]')).startsWith(sound));
      assert.ok((await page.locator('canvas[data-wave="0"]').getAttribute('aria-label')).startsWith('Waveform for ' + sound));
      assert.equal(await page.locator('[data-track-row] img').count(), 0);
      assert.doesNotMatch(await page.locator('[data-track-list]').innerText(), /Drag edges to trim/);
      page = await session.openTool('video-suite');
      const film = '<img src=x> &amp; clip.mp4';
      await page.locator('[data-add-clips]').setInputFiles(sourceFile(film, await readFile(join(await fixtures(), 'video.mp4')), 'video/mp4'));
      await page.waitForSelector('[data-clip]');
      assert.equal(await page.locator('[data-clip] strong').textContent(), '1. ' + film);
      assert.equal(await page.locator('[data-clip] strong img').count(), 0);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-334 a tool reads a file again when it was changed on disk and chosen a second time',
    async run({ open }) {
      const session = await open();
      await inFolder(async folder => {
        const path = join(folder, 'data.csv');
        const page = await session.openTool('csv-to-json');
        const selector = '#tool-form input[type=file]';
        const run = async () => {
          await page.click('#run');
          await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result')?.firstElementChild && !document.querySelector('.result-empty'));
          await page.waitForTimeout(300);
          return page.locator('#result').innerText();
        };
        await writeFile(path, 'name\nfirst\n');
        await choose(session, selector, path);
        await page.waitForFunction(() => document.querySelector('.selected-files')?.textContent.includes('data.csv'));
        assert.match(await run(), /first/);
        await writeFile(path, 'name\nsecond and longer\n');
        await choose(session, selector, path);
        await page.waitForTimeout(300);
        assert.match(await run(), /second and longer/);
        assert.equal(await page.locator(selector).evaluate(input => input.files[0]?.name), 'data.csv', 'the input still names the file');
      });
    },
  },
  ...[
    ['text-suite', '[data-open]', 'note.txt', 'first', 'second one', page => page.locator('#tool-widget textarea').first().inputValue()],
    ['data-suite', '[data-open]', 'data.csv', 'h\nfirst\n', 'h\nsecond one\n', page => page.inputValue('[data-cell-r="0"][data-cell-c="0"]')],
    ['vector-suite', '[data-open]', 'a.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="9" y="50">first</text></svg>', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="9" y="50">second one</text></svg>',
      page => page.locator('#tool-widget').evaluate(node => node.textContent + [...node.querySelectorAll('input')].map(input => input.value).join(' '))],
  ].map(([tool, selector, name, before, after, shown]) => ({
    tool,
    name: `LK-334 ${tool} opens the same file again after it was changed on disk`,
    async run({ open }) {
      const session = await open();
      await inFolder(async folder => {
        const path = join(folder, name);
        const page = await session.openTool(tool);
        const until = async word => {
          for (let i = 0; i < 600; i++) { if ((await shown(page)).includes(word)) return; await page.waitForTimeout(100); }
          assert.fail(`"${word}" does not appear`);
        };
        await writeFile(path, before);
        await choose(session, `#tool-widget ${selector}`, path);
        await until('first');
        await writeFile(path, after);
        await choose(session, `#tool-widget ${selector}`, path);
        await until('second one');
      });
    },
  })),
  {
    tool: 'pdf-suite',
    name: 'LK-334 file inputs of the other Studios and widgets can take the same file again',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const cases = [
        ['pdf-suite', '[data-open]', 'sample.pdf'], ['pdf-suite', '[data-merge-file]', 'sample.pdf'], ['pdf-suite', '[data-stamp-file]', 'chart.png'],
        ['image-editor', '[data-open]', 'chart.png'], ['image-editor', '[data-add-image-file]', 'chart.png'], ['social-suite', '[data-subject]', 'chart.png'],
        ['document-suite', '[data-logo-image]', 'chart.png'], ['document-suite', '[data-open-spec]', 'alpha.txt'], ['video-suite', '[data-sub-file]', 'sample.srt'],
        ['gif-editor', '[data-add-frames]', 'alpha.txt'], ['gif-editor', '[data-gif-file]', 'animation.gif'], ['colorblind-simulator', 'input[type=file]', 'chart.png'],
        ['font-specimen', '[data-file]', 'font.ttf'], ['audio-trim-widget', '[data-file]', 'tone.wav'],
      ];
      const session = await open({ init: () => {
        window.sent = 0;
        document.addEventListener('change', event => { if (event.target.matches?.('input[type=file]')) window.sent++; }, true);
      } });
      const failed = [];
      for (const [tool, selector, file] of cases) {
        const page = await session.openTool(tool);
        await page.waitForSelector(`#tool-widget ${selector}`, { state: 'attached' });
        await choose(session, `#tool-widget ${selector}`, join(folder, file));
        await page.waitForFunction(() => window.sent === 1);
        await page.waitForTimeout(400);
        await choose(session, `#tool-widget ${selector}`, join(folder, file));
        await page.waitForTimeout(200);
        if (await page.evaluate(() => window.sent) !== 2) failed.push(`${tool} ${selector}`);
      }
      assert.deepEqual(failed, []);
    },
  },
  {
    tool: 'settings',
    name: 'LK-334 the same settings backup can be imported again after its passphrase was missing',
    async run({ open, fixtures }) {
      const session = await open({ init: () => {
        window.sent = 0;
        document.addEventListener('change', event => { if (event.target.matches?.('#profile-import')) window.sent++; }, true);
      } });
      const { page } = session;
      await page.goto(session.origin + '/#/settings');
      await page.waitForSelector('#profile-import', { state: 'attached' });
      const path = join(await fixtures(), 'data.csv');
      await choose(session, '#profile-import', path);
      await page.waitForFunction(() => window.sent === 1);
      await page.waitForTimeout(300);
      await choose(session, '#profile-import', path);
      await page.waitForFunction(() => window.sent === 2);
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-419 Copy all copies the text in every mode of Text Studio over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await session.openTool('text-suite');
      assert.equal(await page.evaluate(() => isSecureContext), false);
      const editor = page.locator('#tool-widget textarea').first();
      for (const mode of ['edit', 'split', 'preview', 'diff']) {
        await page.click('[data-mode-edit]');
        await editor.fill('text of ' + mode);
        await page.click(`[data-mode-${mode}]`);
        await menu(page, 'File', 'copy');
        await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent === 'Copied all text.');
        assert.equal(await pasted(page), 'text of ' + mode);
      }
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-419 Copy all says so when copying failed',
    async run({ open }) {
      const session = await open({ plainHttp: true, init: () => { document.execCommand = () => false; } });
      const page = await session.openTool('text-suite');
      await page.locator('#tool-widget textarea').first().fill('text');
      await menu(page, 'File', 'copy');
      await page.waitForFunction(() => /^Could not copy/.test(document.querySelector('#tool-widget [role=status]').textContent));
    },
  },
  {
    tool: 'snippets',
    name: 'LK-489 Copy works and answers in the widgets over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('snippets');
      await page.fill('[data-name]', 'greeting');
      await page.fill('[data-body]', 'Hello\nthere <b>');
      await page.click('[data-add]');
      await page.click('[data-copy]');
      await page.waitForFunction(() => /Copied/.test(document.querySelector('#tool-widget').textContent));
      assert.equal(await pasted(page), 'Hello\nthere <b>');

      page = await session.openTool('emoji-picker');
      await page.locator('.emoji-grid button').nth(2).click();
      await page.waitForFunction(() => /^Copied/.test(document.querySelector('#tool-widget [role=status]').textContent));
      assert.equal(await pasted(page), '😂');

      page = await session.openTool('easing-editor');
      await page.click('[data-copy]');
      await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent === 'Copied.');
      assert.match(await pasted(page), /cubic-bezier/);

      page = await session.openTool('social-suite');
      await page.locator('[data-social-tool="caption"]').click();
      await page.fill('[data-caption]', 'New & <b>shiny</b>');
      await page.locator('[data-copy-caption]').first().evaluate(node => node.click());
      await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Caption copied'));
      assert.match(await pasted(page), /^New & <b>shiny<\/b>/);
    },
  },
  {
    tool: 'clipboard-manager',
    name: 'LK-489 features that need localhost or HTTPS say so over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const says = async (page, sentence = 'This needs localhost or HTTPS.') => page.waitForFunction(text => document.querySelector('#tool-widget').textContent.includes(text), sentence);
      let page = await session.openTool('clipboard-manager');
      await page.click('[data-capture]');
      await says(page);
      page = await session.openTool('voice-recorder');
      await page.click('[data-start]');
      await says(page);
      page = await session.openTool('barcode-scanner');
      await page.click('[data-start]');
      await says(page);
      page = await session.openTool('camera-filters');
      await says(page);
      page = await session.openTool('eyedropper-picker');
      await page.click('[data-pick]');
      await says(page);
      page = await session.openTool('serial-console');
      await page.click('[data-connect]');
      await says(page);
      page = await session.openTool('audio-suite');
      await menu(page, 'File', 'record');
      await says(page);
      for (const [hash, action] of [['#/settings', 'watch-pick'], ['#/', 'camera-intake'], ['#/tool/json-formatter', 'screen-ocr']]) {
        await page.goto('about:blank');
        await page.goto(session.origin + '/' + hash);
        const button = page.locator(`[data-action="${action}"]`).first();
        await button.waitFor({ state: 'attached' });
        await button.evaluate(node => node.click());
        await page.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('This needs localhost or HTTPS.')).catch(() => assert.fail(`${action} does not name the reason`));
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 the Image Editor opens SVG, TIFF and ICO files and names a format it cannot open',
    async run({ open, fixtures }) {
      const session = await open();
      const folder = await fixtures();
      const page = await session.openTool('image-editor');
      for (const [file, size] of [['vector.svg', '120 × 50'], ['sample.tiff', '384 × 256'], ['sample.ico', '128 × 256'], ['chart.webp', '384 × 256']]) {
        await page.locator('[data-open]').setInputFiles(join(folder, file));
        const [width, height] = size.split(' × ');
        await page.waitForFunction(([w, h]) => new RegExp(`${w}\\s*[×x]\\s*${h}`).test(document.querySelector('#tool-widget').innerText), [width, height]).catch(() => assert.fail(`${file}: ${size} does not appear`));
      }
      const layers = await page.locator('[data-layer-name]').count();
      await page.locator('[data-add-image-file]').setInputFiles(join(folder, 'vector.svg'));
      await page.waitForFunction(count => document.querySelectorAll('[data-layer-name]').length === count + 1, layers);
      const accept = await page.locator('[data-open]').getAttribute('accept');
      assert.ok(!accept.includes('image/*') && accept.includes('.psd') && accept.includes('.svg'));
      await page.locator('[data-open]').setInputFiles(sourceFile('photo.jxl', 'x', 'image/jxl'));
      await page.waitForFunction(() => /JXL files cannot be opened here\. Use PNG/.test(document.querySelector('#tool-widget [role=status]').textContent));
      await page.locator('[data-open]').setInputFiles(sourceFile('broken.png', 'x', 'image/png'));
      await page.waitForFunction(() => /This PNG file could not be read/.test(document.querySelector('#tool-widget [role=status]').textContent));
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 a picture opens by its content when its name has the wrong ending',
    async run({ open, fixtures }) {
      const session = await open();
      const folder = await fixtures();
      const page = await session.openTool('image-editor');
      for (const [file, name, size] of [['chart.jpg', 'IMG_0001.HEIC', 384], ['vector.svg', 'logo.png', 120], ['chart.png', 'scan.tif', 384], ['sample.ico', 'icon.png', 128], ['chart.webp', 'logo.svg', 384], ['vector.svg', 'drawing.jpg', 120], ['sample.tiff', 'scan.jpg', 384], ['chart.bmp', 'photo.heic', 384]]) {
        await page.locator('[data-open]').setInputFiles(sourceFile(name, await readFile(join(folder, file)), ''));
        await page.waitForFunction(width => document.querySelector('canvas[data-stage]').width === width, size).catch(async () => assert.fail(`${file} as ${name}: ${await status(page)}`));
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 TIFF files open with the right colours, or the message says that this kind cannot be opened',
    timeout: 60000,
    async run({ open, fixtures }) {
      const session = await open();
      const folder = await fixtures();
      const page = await session.openTool('image-editor');
      const kinds = {
        'CMYK, 16 bits': ['-colorspace', 'CMYK', '-depth', '16', '-compress', 'lzw'],
        'CMYK, 8 bits': ['-colorspace', 'CMYK', '-depth', '8', '-compress', 'zip'],
        'RGB, 16 bits': ['-depth', '16', '-compress', 'none'],
        'RGB as JPEG': ['-depth', '8', '-compress', 'jpeg'],
        'gray, 16 bits, white is 0': ['-colorspace', 'Gray', '-depth', '16', '-define', 'quantum:polarity=min-is-white'],
        '16 colours': ['-colors', '16', '-type', 'Palette', '-compress', 'lzw'],
      };
      const make = options => execFileSync('magick', [join(folder, 'chart.png'), ...options, 'tif:-'], { maxBuffer: 1e8 });
      const openPicture = async (name, tif) => {
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
        await page.locator('[data-open]').setInputFiles(sourceFile(name, tif, 'image/tiff'));
        await page.waitForFunction(() => /^(?!Opening)./.test(document.querySelector('#tool-widget [role=status]').textContent));
        return status(page);
      };
      const rightColors = async (kind, tif, by = 3) => {
        for (const [x, y] of [[192, 128], [20, 240], [300, 30]]) {
          const right = [...execFileSync('magick', ['tif:-', '-crop', `1x1+${x}+${y}`, '-depth', '8', 'rgb:-'], { input: tif }).subarray(0, 3)];
          const shown = await page.evaluate(([x, y]) => [...document.querySelector('canvas[data-stage]').getContext('2d').getImageData(x, y, 1, 1).data], [x, y]);
          assert.ok(right.every((value, i) => Math.abs(value - shown[i]) <= by), `${kind}: ${shown} instead of ${right}`);
        }
      };
      for (const [kind, options] of Object.entries(kinds)) {
        const tif = make(options);
        assert.match(await openPicture('scan.tif', tif), /Loaded 384×256/, kind);
        await rightColors(kind, tif);
      }
      // Safari opens this kind itself, with the right colors.
      const lab = make(['-colorspace', 'Lab']), said = await openPicture('lab.tif', lab);
      if (/^Loaded 384×256/.test(said)) await rightColors('Lab', execFileSync('magick', ['tif:-', '-colorspace', 'sRGB', 'tif:-'], { input: lab, maxBuffer: 1e8 }), onMac ? 45 : 6); // macOS moves colors that no screen can show nearer to gray.
      else assert.match(said, /This kind of TIFF file cannot be opened here\./);
      const bigTiff = execFileSync('magick', [join(folder, 'chart.png'), 'tiff64:-'], { maxBuffer: 1e8 });
      assert.equal(bigTiff[2], 43);
      // macOS opens this kind itself, too.
      const answer = await openPicture('big.tif', bigTiff);
      if (onMac && /^Loaded 384×256/.test(answer)) await rightColors('BigTIFF', bigTiff);
      else assert.match(answer, /This kind of TIFF file cannot be opened here\. Save the picture as PNG/);
      // Camera files hold a small preview first. Opening that as the photo would be wrong.
      assert.match(await openPicture('photo.nef', make(['-resize', '160x'])), /^NEF files cannot be opened here\. Use PNG/);
      const refused = /^This kind of TIFF file cannot be opened here\./, preview = { width: 160, height: 107, tags: { 254: 1 } };
      const photo = { width: 384, height: 256, tags: { 259: 34713, 262: 32803 } }; // as cameras of Nikon store it
      assert.match(await openPicture('photo.tif', grayTiff([preview], photo)), refused);
      // Only macOS reads pixels of 32 bits, and it takes the first picture of a file.
      const wide = { width: 384, height: 256, pixel: [0, 0, 0, 63], tags: { 339: 3 } };
      assert.match(await openPicture('wide.tif', grayTiff([wide])), onMac ? /^Loaded 384×256/ : refused);
      assert.match(await openPicture('second.tif', grayTiff([preview, wide])), refused);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 of two pictures the one chosen last stays in the Image Editor, and the status line says what is being opened',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: slowFiles });
      const page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(await named(join(folder, 'chart.png'), 'slow.png'));
      await says(page, /^Opening slow\.png…$/);
      await page.locator('[data-open]').setInputFiles(join(folder, 'sample.ico'));
      await canvasIs(page, 128);
      await finishSlow(page);
      assert.deepEqual(await layerNames(page), ['sample']);
      assert.match(await status(page), /^Loaded 128×/);
      await page.locator('[data-open]').setInputFiles(sourceFile('layers.psd', await readFile(join(folder, 'sample.psd'))));
      await says(page, /^Loaded PSD 40×40/);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 a picture that opens late does not replace what was painted or set in the meantime',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      for (const change of ['brush', 'opacity']) {
        const session = await open({ init: slowFiles });
        const page = await session.openTool('image-editor');
        await page.locator('[data-open]').setInputFiles(join(folder, 'chart.png'));
        await canvasIs(page, 384);
        await page.locator('[data-open]').setInputFiles(await named(join(folder, 'green.png'), 'slow.png'));
        if (change === 'brush') await paint(page);
        else await page.locator('[data-prop-opacity]').fill('40');
        const picture = () => page.evaluate(() => document.querySelector('canvas[data-stage]').toDataURL());
        const mine = await picture();
        await finishSlow(page);
        await says(page, /^slow\.png was not opened, because you changed the picture in the meantime\./);
        assert.ok(await picture() === mine, `${change}: the picture was replaced`);
        await page.locator('[data-open]').setInputFiles(await named(join(folder, 'green.png'), 'slow.png'));
        await says(page, /^Loaded/);
        assert.deepEqual(await layerNames(page), ['slow'], 'choosing it again opens it');
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 a layer picture that opens late waits for the end of a stroke, and stays out of another project',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: slowFiles });
      let page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(join(folder, 'chart.png'));
      await canvasIs(page, 384);
      await page.locator('[data-add-image-file]').setInputFiles(await named(join(folder, 'green.png'), 'slow.png'));
      await says(page, /^Opening slow\.png…$/);
      await paint(page, async () => { await finishSlow(page); assert.deepEqual(await layerNames(page), ['chart'], 'during the stroke'); });
      await says(page, /^Added slow\.png as a layer\.$/);
      assert.deepEqual(await layerNames(page), ['slow', 'chart']);
      page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(join(folder, 'chart.png'));
      await canvasIs(page, 384);
      await page.locator('[data-add-image-file]').setInputFiles(await named(join(folder, 'green.png'), 'slow.png'));
      await page.locator('[data-open]').setInputFiles(join(folder, 'sample.ico'));
      await canvasIs(page, 128);
      await finishSlow(page);
      await says(page, /^slow\.png was not added, because another picture was opened in the meantime\.$/);
      assert.deepEqual(await layerNames(page), ['sample']);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 a picture that opens after the Image Editor was left does not replace the stored project',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: slowFiles });
      const page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(join(folder, 'chart.png'));
      await autosaved(page, 'autosave-image');
      await page.locator('[data-open]').setInputFiles(await named(join(folder, 'green.png'), 'slow.png'));
      await page.waitForTimeout(200);
      await leave(page);
      await finishSlow(page);
      await page.waitForTimeout(2000); // a change is stored after 1.2 seconds
      await enter(page, 'image-editor');
      await says(page, /^Restored/);
      assert.deepEqual(await layerNames(page), ['chart']);
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-724 of two pictures the one chosen last stays in Social Studio, PDF Studio and the Colorblind Simulator',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: slowFiles });
      for (const [tool, input, done] of [['social-suite', '[data-subject]', /^Subject loaded: green\.png/], ['pdf-suite', '[data-stamp-file]', /^Stamp image ready/], ['colorblind-simulator', '#tool-widget input[type=file]', /^Simulating/]]) {
        const page = await session.openTool(tool);
        await page.locator(input).setInputFiles(await named(join(folder, 'chart.png'), 'slow.png'));
        await says(page, /^Opening slow\.png…$/);
        await page.locator(input).setInputFiles(join(folder, 'green.png'));
        await says(page, done);
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = 'nothing new'; });
        await finishSlow(page);
        assert.equal(await status(page), 'nothing new', `${tool} shows the first picture`);
      }
    },
  },
  {
    tool: 'pdf-suite',
    name: 'of two documents the one chosen last stays in PDF Studio, and both are in the workbook in Data Studio',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const { PDFDocument } = await import('pdf-lib');
      const small = await PDFDocument.create();
      small.addPage([200, 100]);
      const session = await open({ init: slowFiles });
      for (const [tool, first, second, done] of [
        ['pdf-suite', sourceFile('slow.pdf', await readFile(join(folder, 'sample.pdf'))), sourceFile('small.pdf', await small.save()), /^Loaded small\.pdf — 1 page\./],
        ['data-suite', sourceFile('slow.xlsx', await readFile(join(folder, 'spreadsheet.xlsx'))), sourceFile('small.csv', 'a,b\n1,2'), /^Loaded small\.csv — 1 row × 2 columns/],
      ]) {
        const page = await session.openTool(tool);
        await page.locator('[data-open]').setInputFiles(first);
        await says(page, /^(?:Loading PDF|Opening slow\.xlsx)…$/);
        await page.locator('[data-open]').setInputFiles(second);
        await says(page, done);
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = 'nothing new'; });
        await finishSlow(page);
        if (tool === 'data-suite') {
          await says(page, /^Loaded slow\.xlsx — 1 sheet\. Added as a new sheet\.$/);
          assert.equal(await page.locator('[data-sheet-tab]').count(), 2);
          await page.click('[data-sheet-tab="0"]');
          assert.deepEqual(await page.locator('[data-header], [data-cell-r="0"]').evaluateAll(fields => fields.map(field => field.value)), ['a', 'b', '1', '2']);
          continue;
        }
        await page.waitForTimeout(500);
        assert.equal(await status(page), 'nothing new', `${tool} shows the first document`);
      }
    },
  },
  {
    tool: 'pdf-suite',
    name: 'a document that opens late does not replace what was changed in the meantime in PDF Studio, and is added as a sheet in Data Studio',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const pages = page => page.locator('[data-page-grid] .page-card').count();
      const cell = page => page.locator('[data-cell-r="0"][data-cell-c="0"]');
      const session = await open({ init: slowFiles });
      const refused = /^slow\.\w+ was not opened, because you changed the document in the meantime\./;
      for (const [tool, first, slow, edit, result, kept, message = refused] of [
        ['pdf-suite', 'sample.pdf', 'sample.pdf', async page => { await page.locator('#tool-widget [data-menu-action="add-blank"]').first().evaluate(node => node.click()); await says(page, /^Blank page added/); }, pages, 4],
        ['pdf-suite', 'sample.pdf', 'sample.pdf', page => page.locator('[data-meta-title]').evaluate(node => { node.value = 'Mine'; }), page => page.locator('[data-meta-title]').inputValue(), 'Mine'],
        ['data-suite', 'data.csv', 'spreadsheet.xlsx', async page => { await cell(page).fill('mine'); await cell(page).blur(); },
          async page => { await page.click('[data-sheet-tab="0"]'); return cell(page).inputValue(); }, 'mine', /^Loaded slow\.xlsx — \d+ sheets?\. Added as (?:a new sheet|new sheets)\./],
      ]) {
        const page = await session.openTool(tool);
        const file = async () => sourceFile('slow' + slow.slice(slow.indexOf('.')), await readFile(join(folder, slow)));
        await page.locator('[data-open]').setInputFiles(join(folder, first));
        // After a reload the document of the last session comes first.
        await says(page, new RegExp('^Loaded ' + first));
        await page.waitForTimeout(300);
        await page.locator('[data-open]').setInputFiles(await file());
        await edit(page);
        await page.waitForTimeout(300);
        await finishSlow(page);
        await says(page, message);
        assert.equal(await result(page), kept, tool);
        await page.locator('[data-open]').setInputFiles(await file());
        await says(page, /^Loaded slow/);
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-724 the GIF Editor adds pictures in the order they were chosen, and drops those chosen before another GIF',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: slowFiles });
      const sizes = page => page.locator('.filmstrip canvas').evaluateAll(nodes => nodes.map(node => node.height));
      let page = await session.openTool('gif-editor');
      await page.locator('[data-add-frames]').setInputFiles(await named(join(folder, 'chart.png'), 'slow.png'));
      await says(page, /^Opening slow\.png…$/);
      await page.locator('[data-add-frames]').setInputFiles(join(folder, 'sample.ico'));
      await finishSlow(page);
      await says(page, /^2 frames · 384×256/);
      assert.deepEqual(await sizes(page), [64, 64], 'the first picture gives the size of all frames');
      page = await session.openTool('gif-editor');
      await page.locator('[data-add-frames]').setInputFiles(await named(join(folder, 'chart.png'), 'slow.png'));
      await page.locator('[data-gif-file]').setInputFiles(join(folder, 'animation.gif'));
      await says(page, /^\d+ frames/);
      const frames = await page.locator('.filmstrip canvas').count();
      await finishSlow(page);
      assert.equal(await page.locator('.filmstrip canvas').count(), frames, 'pictures chosen before the GIF');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-724 a HEIC photo opens with the right colours, and the browser reads it itself where it can',
    async run({ open }) {
      let session = await open();
      let page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(sourceFile('photo.heic', HEIC));
      await says(page, /^Loaded 384×256/);
      const shown = await page.evaluate(() => [[10, 10], [200, 120]].map(([x, y]) => [...document.querySelector('canvas[data-stage]').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)));
      for (const [i, right] of [[228, 63, 46], [144, 91, 139]].entries()) assert.ok(right.every((value, k) => Math.abs(value - shown[i][k]) <= 4), `${shown[i]} instead of ${right}`);
      session = await open({ init: () => {
        const make = window.createImageBitmap;
        window.createImageBitmap = (source, ...rest) => source?.name === 'photo.heic' ? make.call(window, new ImageData(30, 20)) : make.call(window, source, ...rest);
      } });
      page = await session.openTool('image-editor');
      await page.locator('[data-open]').setInputFiles(sourceFile('photo.heic', HEIC));
      await says(page, /^Loaded 30×20/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-724 sound, video and picture files with less common endings are offered and open',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      await inFolder(async made => {
        const make = (name, ...options) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(folder, name.startsWith('v') ? 'video.mp4' : name.endsWith('apng') ? 'chart.png' : 'tone.wav'), ...options, join(made, name)]);
        make('book.m4b', '-c:a', 'aac', '-f', 'ipod');
        make('song.mka', '-c:a', 'libopus');
        make('call.3gp', '-c:a', 'aac', '-f', '3gp');
        make('v-phone.3gp', '-c', 'copy', '-f', 'mp4');
        make('moving.apng', '-f', 'apng');
        const session = await open();
        for (const [tool, input, files, done] of [
          ['audio-suite', '[data-add-tracks]', ['book.m4b', 'song.mka', 'call.3gp'], /^Added 1 track/],
          ['video-suite', '[data-add-clips]', ['v-phone.3gp'], /^Added 1 clip/],
          ['image-editor', '[data-open]', ['moving.apng'], /^Loaded 384×256/],
        ]) {
          const page = await session.openTool(tool);
          const offered = (await page.locator(input).getAttribute('accept')).split(',');
          for (const file of files) {
            assert.ok(offered.includes(file.slice(file.lastIndexOf('.'))), `${tool} does not offer ${file}`);
            await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
            await page.locator(input).setInputFiles(join(made, file));
            await says(page, done);
          }
        }
      });
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'of two sounds the one chosen last counts in Audio Trim and the BPM finder',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: () => {
        const decode = BaseAudioContext.prototype.decodeAudioData;
        let first = true;
        BaseAudioContext.prototype.decodeAudioData = async function (...args) {
          const sound = await decode.apply(this, args);
          // Not the 64 samples from which src/shared/sound.js learns how the browser reads sound
          if (first && sound.duration > 0.1) { first = false; await new Promise(resolve => { window.finishFirst = resolve; }); }
          return sound;
        };
      } });
      await inFolder(async made => {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=200:duration=3', join(made, 'long.wav')]);
        for (const [tool, done, shown] of [['audio-trim-widget', /^Loaded tone\.wav/, '[data-end-label]'], ['bpm-key-finder', /Estimated key/, '[data-face]']]) {
          const page = await session.openTool(tool);
          await page.locator('#tool-widget input[type=file]').setInputFiles(join(made, 'long.wav'));
          await page.waitForFunction(() => window.finishFirst);
          await page.locator('#tool-widget input[type=file]').setInputFiles(join(folder, 'tone.wav'));
          await says(page, done);
          await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = 'nothing new'; });
          const before = await page.locator(shown).textContent();
          await page.evaluate(() => window.finishFirst());
          await page.waitForTimeout(500);
          assert.equal(await status(page), 'nothing new', tool);
          assert.equal(await page.locator(shown).textContent(), before);
        }
      });
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-724 Social Studio, PDF stamps, the GIF Editor and the Colorblind Simulator open SVG and TIFF files',
    async run({ open, fixtures }) {
      const session = await open();
      const folder = await fixtures();
      let page = await session.openTool('social-suite');
      const plain = await page.evaluate(() => document.querySelector('canvas[data-stage]').toDataURL());
      await page.locator('[data-subject]').setInputFiles(join(folder, 'vector.svg'));
      await page.waitForFunction(before => document.querySelector('canvas[data-stage]').toDataURL() !== before, plain);
      page = await session.openTool('colorblind-simulator');
      await page.locator('#tool-widget input[type=file]').setInputFiles(join(folder, 'sample.tiff'));
      await page.waitForFunction(() => document.querySelector('[data-original]').width === 384);
      page = await session.openTool('gif-editor');
      await page.locator('[data-add-frames]').setInputFiles([join(folder, 'sample.tiff'), join(folder, 'vector.svg')]);
      await page.waitForFunction(() => document.querySelectorAll('.filmstrip canvas, .filmstrip img').length >= 2);
      page = await session.openTool('pdf-suite');
      await page.locator('[data-open]').setInputFiles(join(folder, 'sample.pdf'));
      await page.waitForFunction(() => document.querySelector('canvas[data-preview]').width > 300);
      await page.locator('[data-stamp-file]').setInputFiles(join(folder, 'vector.svg'));
      await page.waitForFunction(() => /stamp/i.test(document.querySelector('#tool-widget [role=status]').textContent) && !/could not/i.test(document.querySelector('#tool-widget [role=status]').textContent));
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-724 the file pickers of the Studios and widgets offer no whole families of files',
    async run({ open }) {
      const session = await open();
      for (const tool of [...STUDIOS, 'gif-editor', 'colorblind-simulator', 'barcode-scanner', 'audio-trim-widget', 'video-trim-widget', 'm3u-player', 'bpm-key-finder']) {
        const page = await session.openTool(tool);
        const wide = await page.locator('#tool-widget input[type=file]').evaluateAll(inputs => inputs.map(input => input.accept).filter(accept => /(?:image|audio|video)\/\*|\.avi(?!f)/.test(accept)));
        assert.deepEqual(wide, [], tool);
      }
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-724 Document Studio puts an SVG or WebP logo into the PDF',
    async run({ open, fixtures }) {
      const session = await open();
      const folder = await fixtures();
      for (const [file, name] of [['vector.svg', 'vector.svg'], ['chart.webp', 'chart.webp'], ['chart.jpg', 'logo.png'], ['chart.webp', 'logo.jpg']]) {
        const page = await session.openTool('document-suite');
        await page.locator('[data-logo-image]').setInputFiles(sourceFile(name, await readFile(join(folder, file)), name.endsWith('png') ? 'image/png' : name.endsWith('jpg') ? 'image/jpeg' : ''));
        await menu(page, 'Export', 'generate').catch(() => menu(page, 'File', 'generate'));
        const link = page.locator('#tool-widget a[download$=".pdf"]').first();
        await link.waitFor({ state: 'attached' });
        const images = await link.evaluate(async node => new TextDecoder('latin1').decode(await (await fetch(node.href)).arrayBuffer()).split('/Subtype /Image').length - 1);
        assert.ok(images >= 1, `${file} as ${name}`);
      }
      const slow = await open({ init: slowFiles });
      const page = await slow.openTool('document-suite');
      await page.locator('[data-logo-image]').setInputFiles(sourceFile('slow.heic', HEIC));
      await page.locator('[data-generate]').evaluate(button => button.click());
      await says(page, /^Generating the PDF…$/);
      await finishSlow(page);
      await says(page, /^Generated .* PDF\.$/);
      const [bytes, photos] = await page.locator('#tool-widget a[download$=".pdf"]').first().evaluate(async node => {
        const pdf = new TextDecoder('latin1').decode(await (await fetch(node.href)).arrayBuffer());
        return [pdf.length, pdf.split('/DCTDecode').length - 1];
      });
      assert.ok(photos === 1 && bytes < 100000, 'a photo is stored as JPEG');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-778 no audio engine and no file link is left after leaving a Studio',
    timeout: 90000,
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ init: () => {
        const contexts = window.contexts = [];
        for (const name of ['AudioContext']) {
          const Native = window[name];
          window[name] = class extends Native { constructor(...args) { super(...args); contexts.push(this); } };
        }
      } });
      const { page } = session;
      await session.context.addInitScript(countLinks);
      await session.openTool('audio-suite');
      for (let i = 0; i < 3; i++) {
        await page.locator('[data-add-tracks]').setInputFiles(join(folder, 'tone.wav'));
        await page.waitForSelector('[data-track-row]');
        await leave(page);
        await enter(page, 'audio-suite');
      }
      await leave(page);
      assert.deepEqual(await page.evaluate(() => window.contexts.filter(context => context.state !== 'closed').length), 0, 'open audio engines');
      await enter(page, 'video-suite');
      await page.locator('[data-add-clips]').setInputFiles([join(folder, 'video.mp4')]);
      await page.waitForSelector('[data-clip] img');
      await autosaved(page, 'autosave-video');
      await leave(page);
      // A clip that came back with the last session, and is removed before leaving.
      await enter(page, 'video-suite');
      await page.waitForSelector('[data-clip] img');
      await page.locator('[data-clip]').click();
      await page.locator('#tool-widget [data-menu-action="del"]').first().evaluate(item => item.click());
      await page.waitForSelector('[data-clip]', { state: 'detached' });
      await page.waitForTimeout(500);
      await leave(page);
      assert.deepEqual(await page.evaluate(() => [...window.links.values()]), [], 'links to video clips');
      await enter(page, 'image-editor');
      await page.locator('[data-open]').setInputFiles(join(folder, 'chart.png'));
      await page.waitForFunction(() => /384/.test(document.querySelector('#tool-widget').innerText));
      for (let i = 0; i < 2; i++) {
        await menu(page, 'File', 'export');
        await page.locator('#tool-widget [role=dialog]:visible [data-export]').first().click();
        await page.waitForTimeout(700);
        await page.keyboard.press('Escape');
      }
      await leave(page);
      assert.deepEqual(await page.evaluate(() => [...window.links.values()]), [], 'file links');
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-778 every Studio downloads its work, and leaving it frees the files and causes no error',
    timeout: 120000,
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const work = {
        'image-editor': ['[data-open]', 'chart.png', null],
        'pdf-suite': ['[data-open]', 'sample.pdf', 'export', 'split'],
        'data-suite': ['[data-open]', 'data.csv', 'exp:csv', 'exp:xlsx'],
        'video-suite': ['[data-add-clips]', 'video.mp4', null],
        'audio-suite': ['[data-add-tracks]', 'tone.wav', 'exp:wav'],
        'text-suite': ['[data-open]', 'alpha.txt', 'save:txt', 'save:html'],
        'vector-suite': ['[data-open]', 'vector.svg', 'exp:svg', 'exp:png'],
        'document-suite': [null, null, 'generate', 'exp-spec'],
        'social-suite': ['[data-subject]', 'chart.png', '[data-exp-current]', '[data-exp-all]'],
        'vault-suite': [null, null, null],
        'gif-editor': ['[data-add-frames]', 'chart.png', 'export'],
      };
      for (const [tool, [input, file, ...exports]] of Object.entries(work)) {
        const session = await open({ init: () => {
          const make = URL.createObjectURL, drop = URL.revokeObjectURL;
          const links = window.links = new Set();
          window.made = 0;
          URL.createObjectURL = value => { window.made++; const url = make.call(URL, value); links.add(url); return url; };
          URL.revokeObjectURL = url => { links.delete(url); drop.call(URL, url); };
        } });
        const page = await session.openTool(tool);
        if (file) {
          await page.locator(input).setInputFiles(join(folder, file));
          await says(page, /^(?:Loaded|Added|Imported|Opened|Subject loaded|\d+ frames?)/);
        }
        await page.waitForTimeout(700);
        for (const action of exports.filter(Boolean)) {
          const before = await page.evaluate(() => window.made);
          await page.locator('#tool-widget ' + (action.startsWith('[') ? action : `[data-menu-action="${action}"]`)).first().evaluate(node => node.click());
          await page.waitForFunction(count => window.made > count, before).catch(() => assert.fail(`${tool} ${action} makes no file`));
          await page.waitForFunction(() => { const link = document.querySelector('#tool-widget a[download][href^="blob:"]'); return !link || link.download.length > 3; });
        }
        await page.evaluate(() => { location.hash = '#/tool/yaml-to-toml'; });
        await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'YAML to TOML').catch(() => assert.fail(tool + ' cannot be left'));
        assert.deepEqual(session.log.filter(line => line.startsWith('pageerror')), [], tool);
        await page.waitForFunction(() => window.links.size === 0).catch(() => assert.fail(tool + ' leaves links to its files behind'));
        await session.close();
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-842 leaving before the Image Editor has loaded leaves nothing behind that takes Ctrl+D',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      let arrived;
      const loaded = new Promise(resolve => { arrived = resolve; });
      await page.route(/image-editor[^/]*\.js/, async route => { await new Promise(resolve => setTimeout(resolve, 900)); await route.continue(); arrived(); });
      await page.goto(session.origin + '/#/browse');
      await page.waitForSelector('.tool-card');
      await page.evaluate(() => { location.hash = '#/tool/image-editor'; });
      await page.waitForSelector('#tool-widget', { state: 'attached' }); // empty until the Studio has loaded
      await page.waitForTimeout(150);
      await page.evaluate(() => { location.hash = '#/browse'; });
      await page.waitForSelector('.tool-card');
      await loaded;
      await page.waitForTimeout(700);
      const taken = await page.evaluate(() => ['d', 'z', 'y'].filter(key => !document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))));
      assert.deepEqual(taken, []);
    },
  },
];
