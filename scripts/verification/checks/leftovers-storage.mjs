// Studio projects of every kind in a profile backup, what stays in browser storage, and requests of the network tools.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { EDITS, descriptions, editor, filesOf, gifFile, layerNames, picker, picture, pixel, projects, says, setField, settled, slowFiles, statusOf, trackNames, wait, wavFile } from './autosave.mjs';

const settings = async (session, selector) => {
  await session.page.goto('about:blank');
  await session.page.goto(session.origin + '/#/settings');
  await session.page.waitForSelector(selector, { state: 'attached' });
  return session.page;
};
const toast = (page) => page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent || '');
// Returns the backup and the message.
const exportProfile = async (session, withFiles = true) => {
  const page = await settings(session, '[data-action="export-profile"]');
  if (!withFiles) await page.uncheck('[data-backup-files]');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-action="export-profile"]')]);
  await page.waitForFunction(() => /^Profile exported/.test(document.querySelector('#notice')?.textContent));
  return { backup: await readFile(await download.path()), message: await toast(page) };
};
const importProfile = async (session, backup) => {
  const page = await settings(session, '#profile-import');
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.setInputFiles('#profile-import', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(backup) })]);
  await page.waitForFunction(() => /^Profile imported/.test(document.querySelector('#notice')?.textContent));
  return toast(page);
};
const press = (page, selector) => page.locator(selector).first().evaluate((node) => node.click());
const createSticker = async (page) => {
  await press(page, '[data-start-create]');
  await page.fill('[data-create-name]', 'Sticker');
  await press(page, '[data-create-go]');
  await press(page, '[data-add-text]');
  await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
};
const deleteLayer = async (page, name) => {
  const index = (await layerNames(page)).indexOf(name);
  await page.locator('.layer-row').nth(index).click({ position: { x: 4, y: 4 } });
  await press(page, '[data-layer-foot="del"]');
};
const fieldText = (selector) => async (page) => (await page.locator(selector).first().inputValue());
const drawRect = async (page) => {
  await press(page, '[data-vector-tool="rect"]');
  const box = await page.locator('canvas[data-stage]').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 4 });
  await page.mouse.up();
};
const editOf = (tool) => ({ tool, studio: EDITS[tool].studio, make: async (page, folder) => { await EDITS[tool].begin(page, folder); await EDITS[tool].edit(page); }, shown: EDITS[tool].shown });
// Every kind of project: with files, without, and only text.
const WITH_FILES = [
  { tool: 'image-editor', studio: 'image', make: async (page) => { await picker(page, '[data-open]').setInputFiles(await picture(page, 'photo.png', '#00a000')); await says(page, /^Loaded/); await press(page, '[data-add-text]'); }, shown: async (page) => (await layerNames(page)).join() + (await pixel(page, 2, 2)) },
  ...['pdf-suite', 'gif-editor', 'audio-suite', 'video-suite', 'social-suite'].map(editOf),
  {
    tool: 'document-suite', studio: 'document', shown: async (page) => [await fieldText('[data-doc-title]')(page), await page.locator('[data-logo-image], [data-watermark-image]').evaluateAll((nodes) => nodes.map((node) => node.files[0]?.name))].join(),
    async make(page) {
      await setField(page, '[data-doc-title]', 'With a logo');
      await picker(page, '[data-logo-image]').setInputFiles(await picture(page, 'logo.png', '#c00000', 20, 10));
      await picker(page, '[data-watermark-image]').setInputFiles(await picture(page, 'mark.png', '#0000c0', 30, 10));
      await page.waitForFunction(() => ['logo.png', 'mark.png'].every((name) => localStorage.getItem('localkit:autosave-document')?.includes(name)));
    },
  },
];
const WITHOUT_FILES = [
  { tool: 'image-editor', studio: 'image', make: async (page) => { await createSticker(page); await deleteLayer(page, 'Sticker'); }, shown: async (page) => (await layerNames(page)).join() },
  { tool: 'social-suite', studio: 'social', make: (page) => setField(page, '[data-caption]', 'Only words'), shown: fieldText('[data-caption]') },
  { tool: 'document-suite', studio: 'document', make: (page) => setField(page, '[data-doc-title]', 'Only text'), shown: fieldText('[data-doc-title]') },
  { tool: 'text-suite', studio: 'text', make: (page) => editor(page).fill('some text'), shown: (page) => editor(page).inputValue() },
  { tool: 'data-suite', studio: 'data', make: (page) => setField(page, '[data-cell-r="0"][data-cell-c="0"]', 'a cell'), shown: fieldText('[data-cell-r="0"][data-cell-c="0"]') },
  { tool: 'vector-suite', studio: 'vector', make: drawRect, shown: async (page) => String(await page.locator('[data-el-row]').count()) },
];
const listen = (answer) => new Promise((resolve) => {
  const server = createServer(answer).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close() { server.close(); server.closeAllConnections(); } }));
});
// The text that version 1.1.0 stores for a picture with a text on it.
const OLD_TEXT = { id: 2, name: 'Text: Old', kind: 'text', x: 0, y: 0, opacity: 1, blend: 'source-over', visible: true, filter: {}, shape: null, text: { str: 'Old', x: 30, y: 20, size: 12, color: '#ffffff', font: 'sans-serif', weight: '400' } };
const oldImage = (...layers) => ({ doc: { w: 60, h: 40 }, activeId: 2, layers });

export const checks = [
  ...[['with files', WITH_FILES, false], ['without files', WITHOUT_FILES, true]].map(([kind, studios, plainHttp]) => ({
    tool: 'settings',
    name: `projects ${kind} of every Studio are the same after a backup and its import into an empty browser`,
    timeout: 240000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open({ plainHttp }), before = {};
      for (const { tool, studio, make, shown } of studios) {
        const page = await session.openTool(tool);
        await page.waitForSelector('#tool-widget [role=status]');
        await make(page, folder);
        await settled(page, studio);
        before[tool] = { shown: await shown(page), text: await descriptions(page, studio), files: await filesOf(page, studio) };
        assert.equal(Object.keys(before[tool].files).length > 0, studios === WITH_FILES, tool);
      }
      const { backup, message } = await exportProfile(session);
      assert.equal(message, 'Profile exported.');
      const other = await open({ plainHttp: !plainHttp });
      assert.equal(await importProfile(other, backup), 'Profile imported.');
      for (const { tool, studio, shown } of studios) {
        assert.equal(await descriptions(other.page, studio), before[tool].text, tool);
        assert.deepEqual(await filesOf(other.page, studio), before[tool].files, tool);
        const page = await other.openTool(tool);
        await says(page, /^Restored/);
        assert.doesNotMatch(await statusOf(page), /no longer|could not/);
        for (let i = 0; i < 300 && (await shown(page)) !== before[tool].shown; i++) await wait(100);
        assert.equal(await shown(page), before[tool].shown, tool);
      }
    },
  })),
  {
    tool: 'image-editor',
    name: 'a backup of version 1.1.0 brings its text layers, and the picture that it does not hold is named',
    async run({ open }) {
      for (const [layers, message, status] of [
        [[OLD_TEXT], 'Profile imported.', /^Restored your autosaved image\.$/],
        [[{ ...OLD_TEXT, id: 1, name: 'photo', kind: 'raster', text: null, hasCanvas: true }, OLD_TEXT], 'Profile imported. The backup does not contain the picture in Image Editor.', /^Restored your autosaved image\. 1 layer is no longer stored\.$/],
      ]) {
        const session = await open({ plainHttp: true });
        assert.equal(await importProfile(session, JSON.stringify({ 'localkit:autosave-image': JSON.stringify(oldImage(...layers)) })), message);
        const page = await session.openTool('image-editor');
        await says(page, status);
        assert.deepEqual(await layerNames(page), ['Text: Old']);
      }
    },
  },
  // A tab that is hidden stores at once, and so does Safari after every change. Only Safari knows GestureEvent.
  ...['in a tab that is hidden after each change', 'in Safari'].map((where, i) => ({
    tool: 'text-suite',
    name: `a long text that became short and then long again is whole after a reload ${where}`,
    async run({ open }) {
      const session = await open({ plainHttp: true, init: i ? () => { window.GestureEvent = class extends UIEvent {}; } : undefined }), page = await session.openTool('text-suite');
      const hide = () => page.evaluate(() => {
        for (const state of ['hidden', 'visible']) {
          Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        }
      });
      const held = () => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:autosave-text') || 'null'));
      // Typing that much takes minutes.
      const write = (text) => editor(page).evaluate((node, value) => { node.value = value; node.dispatchEvent(new InputEvent('input', { bubbles: true })); }, text);
      const long = Array.from({ length: 6000 }, (_, i) => `The quick brown fox jumps over the lazy dog, line ${i}`).join('\n');
      const until = async (test, text) => { for (let tries = 0; tries < 200; tries++, await wait(100)) if (await test(await held())) return; assert.fail(text); };
      await write(long);
      await until((project) => project?.inFile, 'the long text should be in a file');
      await write('short');
      if (!i) await hide();
      await until((project) => project && !project.inFile, 'the short text should be stored without a file');
      await wait(3000);
      await write(long + '\nmy last line');
      if (!i) await hide();
      await until((project) => project?.inFile, 'the long text should be in a file again');
      await wait(3000);
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await editor(page).inputValue(), long + '\nmy last line');
    },
  })),
  {
    tool: 'document-suite',
    name: 'a backup without files names the logo, and importing it here keeps the logo that is stored',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { make } = WITH_FILES.at(-1);
      await make(await session.openTool('document-suite'));
      await settled(session.page, 'document');
      const files = await filesOf(session.page, 'document');
      assert.equal(Object.keys(files).length, 2);
      const { backup, message } = await exportProfile(session, false);
      assert.match(message, /^Profile exported without (\d stored files? and )?the picture in Document Studio\.$/);
      await importProfile(session, backup);
      assert.deepEqual(await filesOf(session.page, 'document'), files);
      await session.openTool('document-suite');
      await says(session.page, /^Restored your autosaved document\.$/);
      const other = await open();
      assert.match(await importProfile(other, backup), /the picture in Document Studio\.$/);
      await other.openTool('document-suite');
      await says(other.page, /The logo and the watermark image could not be read\. Choose them again\./);
    },
  },
  {
    tool: 'image-editor',
    name: 'a backup names every project that it does not hold',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      for (const name of ['one', 'two', 'three']) {
        await picker(page, '[data-open]').setInputFiles(await picture(page, name + '.png', '#00a000'));
        await page.waitForFunction((text) => document.querySelector('[data-layer-name]')?.value === text, name);
      }
      await settled(page, 'image');
      const { message } = await exportProfile(session, false);
      assert.equal(message, 'Profile exported without the projects “three, 60 × 40”, “two, 60 × 40” and “one, 60 × 40” in Image Editor.');
    },
  },
  {
    tool: 'image-editor',
    name: 'work done with version 1.1.0 after a visit with this one stays, and an edit that takes its place does too',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'chart.png', '#00a000'));
      await settled(page, 'image');
      // A deleted layer leaves a copy of the description in the database.
      await press(page, '[data-menu-action="add-fill"]');
      await settled(page, 'image');
      await press(page, '[data-layer-foot="del"]');
      await settled(page, 'image');
      await page.goto('about:blank');
      await page.goto(session.origin + '/#/settings');
      await page.waitForSelector('#main > *');
      await page.evaluate((text) => localStorage.setItem('localkit:autosave-image', text), JSON.stringify(oldImage(OLD_TEXT)));
      await session.openTool('image-editor');
      await says(page, /^Restored/);
      assert.deepEqual(await layerNames(page), ['Text: Old']);
      // An edit whose files are not stored yet when the page closes. The text of version 1.1.0 is still there then.
      await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = () => {}; });
      await press(page, '[data-menu-action="add-fill"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('localkit:autosave-image')).savedAt), undefined);
      if (process.env.ENGINE === 'webkit') await wait(700); // src/autosave.js: Safari takes nothing while the page closes, only a moment after the edit
      await session.openTool('image-editor');
      await says(page, /^Restored/);
      assert.equal((await layerNames(page)).length, 2);
    },
  },
  {
    tool: 'text-suite',
    name: 'a project that was open until now is not the one that the limit of five deletes',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), first = await session.openTool('text-suite');
      await editor(first).fill('open for long');
      await settled(first, 'text');
      const second = await session.context.newPage();
      await second.goto(session.origin + '/#/tool/text-suite');
      await says(second, /open in another tab/);
      for (const name of ['1', '2', '3', '4', '5', '6', '7']) {
        await press(second, '[data-create-open]');
        await press(second, '[data-create-go]');
        await editor(second).fill('document ' + name);
        await second.waitForFunction((text) => Object.keys(localStorage).some((key) => key.includes(':autosave-text') && localStorage.getItem(key).includes(text)), 'document ' + name);
      }
      await first.close();
      await second.waitForFunction(() => /open for long/.test(document.querySelector('.earlier-projects').textContent), null, { timeout: 20000 });
      const list = await projects(second);
      assert.equal(list.length, 5);
      assert.ok(list.includes('Open open for long'), list.join());
    },
  },
  {
    tool: 'audio-suite',
    name: 'a reload deletes the file that only Undo needed, but not one that cannot be read',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      await picker(page, '[data-add-tracks]').setInputFiles(['one', 'two', 'three'].map((name, i) => wavFile(name + '.wav', i + 1)));
      await says(page, /^Added 3/);
      await settled(page, 'audio');
      await press(page, '[data-track-del]');
      await settled(page, 'audio');
      const count = async () => Object.keys(await filesOf(page, 'audio')).length;
      assert.equal(await count(), 3);
      await page.reload();
      await says(page, /^Restored/);
      for (let i = 0; i < 300 && (await count()) > 2; i++) await wait(100);
      assert.equal(await count(), 2);
      await page.addInitScript(() => { const read = BaseAudioContext.prototype.decodeAudioData; BaseAudioContext.prototype.decodeAudioData = function (data) { return data.byteLength < 2.5 * 88200 ? Promise.reject(new Error('no')) : read.call(this, data); }; });
      await page.reload();
      await says(page, /Restored/);
      assert.deepEqual(await trackNames(page), ['three']);
      await wait(1500);
      assert.equal(await count(), 2);
    },
  },
  {
    tool: 'gif-editor',
    name: 'a Studio says what it is waiting for when many pictures of the last visit have to be stored first',
    timeout: 90000,
    async run({ open }) {
      const session = await open({ init: slowFiles(500) }), page = await session.openTool('gif-editor');
      await picker(page, '[data-gif-file]').setInputFiles(await gifFile(page, 'long.gif', 60));
      await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 60, null, { timeout: 30000 });
      await page.goto('about:blank');
      await page.goto(session.origin + '/#/tool/gif-editor');
      await says(page, /^Storing what was open when you left: \d+ of 60 files…$/);
      await says(page, /^Restored your autosaved GIF \(60 frames\)/, 60000);
      await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 60);
    },
  },
  {
    tool: 'social-suite',
    name: 'a project that was just begun is stored after a short pause',
    async run({ open }) {
      // Pauses take much longer here than storing does.
      const session = await open({ init: () => { const start = window.setTimeout; window.setTimeout = (run, time, ...values) => start(run, time > 1000 && time < 5000 ? 60000 : time, ...values); } });
      const page = await session.openTool('social-suite');
      await picker(page, '[data-subject]').setInputFiles(await picture(page, 'subject.png', '#0000c0'));
      await says(page, /^Subject loaded/);
      await page.waitForFunction(() => localStorage.getItem('localkit:autosave-social')?.includes('"hasSubject":true'), null, { timeout: 15000 });
    },
  },
  {
    tool: 'audio-suite',
    name: 'a sound made in Audio Studio is stored in a browser whose database takes no Blob, and later saves do not wait for it',
    async run({ open }) {
      // As WebKit does it in a private window: a Blob is refused, and with another request before it the transaction never ends.
      const session = await open({ plainHttp: true, init: () => {
        const own = { ...Object.fromEntries(['put', 'delete', 'get'].map((name) => [name, IDBObjectStore.prototype[name]])) }, { commit } = IDBTransaction.prototype, used = new WeakSet(), held = new WeakSet();
        IDBTransaction.prototype.commit = function () { if (!held.has(this)) commit.call(this); };
        for (const name of ['delete', 'get']) IDBObjectStore.prototype[name] = function (...values) { used.add(this.transaction); return own[name].apply(this, values); };
        IDBObjectStore.prototype.put = function (value, key) {
          const { transaction } = this;
          if (!(value instanceof Blob) && !value.files?.some((file) => file.data instanceof Blob)) { used.add(transaction); return own.put.call(this, value, key); }
          const again = () => { own.get.call(this, 'nothing').onsuccess = again; }, request = own.put.call(this, 'refused', key);
          held.add(transaction);
          if (used.has(transaction)) again(); else request.addEventListener('success', () => transaction.abort());
          return request;
        };
      } });
      const page = await session.openTool('audio-suite');
      await page.locator('[data-menu-action="create"]').evaluate((node) => node.click());
      await page.locator('[data-create-template]').selectOption('tones');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project/);
      const holds = async (words) => { for (let tries = 0; tries < 80; tries++, await wait(100)) if ((await descriptions(page, 'audio')).includes(words)) return; assert.fail(`"${words}" is not stored`); };
      await holds('Test tones');
      await setField(page, '[data-track-name]', 'Renamed');
      await holds('Renamed');
      await page.reload();
      await page.waitForSelector('[data-track-row]');
      assert.deepEqual(await trackNames(page), ['Renamed']);
      // What comes back is the sound: the template lasts four seconds.
      assert.equal(Number(await page.locator('[data-trim-end]').first().inputValue()), 4);
    },
  },
  {
    tool: 'text-suite',
    name: 'the last word of a long document stays although localStorage is nearly full and the database does not finish while the tab closes',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('text-suite');
      const field = page.locator('#tool-widget textarea').first();
      const type = (text) => field.evaluate((node, value) => { node.setRangeText(value, 0, 0); node.dispatchEvent(new Event('input', { bubbles: true })); }, text);
      await page.evaluate(() => {
        localStorage.setItem('reserve', 'x'.repeat(1000));
        for (let size = 1 << 20, index = 0; size >= 1; ) try { localStorage.setItem('filler' + index++, 'x'.repeat(size)); } catch { size >>= 1; }
        localStorage.removeItem('reserve');
      });
      await type('first line\n' + 'lorem ipsum '.repeat(33000));
      await settled(page, 'text');
      await page.evaluate(() => { IDBDatabase.prototype.transaction = () => { throw new Error('too late'); }; });
      await type('LAST ');
      await page.reload();
      await says(page, /^Restored/);
      assert.equal((await field.inputValue()).slice(0, 15), 'LAST first line');
      await type('MORE ');
      await settled(page, 'text');
      await page.reload();
      await says(page, /^Restored/);
      assert.equal((await field.inputValue()).slice(0, 15), 'MORE LAST first');
    },
  },
  {
    tool: 'social-suite',
    name: 'the autosave encodes a large picture outside the page, and it comes back pixel for pixel',
    async run({ open }) {
      const session = await open({ init: () => {
        window.large = 0;
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (...values) { if (this.width * this.height >= 2e6) window.large++; return toBlob.apply(this, values); };
      } });
      const page = await session.openTool('social-suite');
      const file = await picture(page, 'large.png', 'rgb(200 40 90 / .5)', 2000, 1200);
      await picker(page, '[data-subject]').setInputFiles(file);
      await says(page, /^Subject loaded/);
      await page.evaluate(() => { window.large = 0; });
      await settled(page, 'social');
      assert.equal(await page.evaluate(() => window.large), 0);
      const difference = await page.evaluate(async (data) => {
        const pixels = async (blob) => {
          const bitmap = await createImageBitmap(blob), context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        };
        for await (const [name, handle] of (await navigator.storage.getDirectory()).entries()) {
          if (!name.includes('social-subject')) continue;
          const [now, old] = await Promise.all([pixels(await handle.getFile()), pixels(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]))]);
          return now.length === old.length ? now.reduce((most, value, i) => Math.max(most, Math.abs(value - old[i])), 0) : 'another size';
        }
        return 'no file';
      }, file.buffer.toString('base64'));
      assert.ok(difference <= 2, String(difference)); // Colors of half opacity lose up to 2 of 255 levels in the canvas of Firefox and Safari.
    },
  },
  {
    tool: 'url-status-batch',
    name: 'the time limit and the time shown count from the start of a request, also with many addresses of one server',
    async run({ open }) {
      let now = 0, most = 0;
      const slow = await listen((request, response) => { most = Math.max(most, ++now); setTimeout(() => { now--; response.end('ok'); }, 700); });
      try {
        const session = await open();
        const result = await session.runTool('url-status-batch', { urls: Array.from({ length: 40 }, (_, i) => `${slow.url}/${i}`).join('\n'), timeout: 4 }, { timeout: 45000 });
        assert.equal(result.stats.Reachable, '40');
        const times = result.table.map((row) => Number(row[2]));
        assert.ok(Math.min(...times) >= 690 && Math.max(...times) < 3900, times.join());
        assert.ok(most <= 6 && most > 3, `${most} at once`);
      } finally { slow.close(); }
    },
  },
  ...['html-playground', 'css-playground'].map((tool) => ({
    tool,
    name: `${tool} works with a browser extension that sends messages in every frame`,
    async run({ open }) {
      // Its message is the first one that a listener in the frame gets.
      const session = await open({ plainHttp: true, init: () => {
        const add = window.addEventListener;
        if (parent !== window) window.addEventListener = (type, ...values) => { add.call(window, type, ...values); if (type === 'message') window.postMessage({ source: 'extension-content-script', hello: true }, '*'); };
      } });
      const result = await session.runTool(tool);
      assert.equal(result.error, undefined);
      assert.match(result.preview, /<h1>/);
    },
  })),
  {
    tool: 'http-client',
    name: 'HTTP Client reaches LocalKit under the name it was opened by, and says in plain words what is wrong with an address or header',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { hostname } = new URL(session.origin);
      const result = await session.runTool('http-client');
      assert.equal(result.stats.Status, '200 OK');
      for (const [values, error] of [
        [{ url: '127.0.0.1:8080/echo' }, 'Enter a full address with http:// or https://, such as http://192.168.1.10:8080/'],
        [{ url: 'http://' }, 'Enter a full address with http:// or https://, such as http://192.168.1.10:8080/'],
        [{ url: 'http://example.test/' }, `Enter a LAN IP address, ${hostname} or localhost. Public URLs and URL credentials are unavailable.`],
        [{ url: session.origin.replace('//', '//me:secret@') }, `Enter a LAN IP address, ${hostname} or localhost. Public URLs and URL credentials are unavailable.`],
        [{ url: session.origin, headers: 'Bad Name: 1' }, '“Bad Name” cannot be the name of a header. Use letters, digits and hyphens, without spaces.'],
        [{ url: session.origin, headers: 'X-Name: ☃' }, 'The value of the header X-Name has characters that cannot be sent.'],
      ]) assert.equal((await session.runTool('http-client', values)).error, error);
    },
  },
];
