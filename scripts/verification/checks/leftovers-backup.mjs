// Profile backups with damaged data and with work of another profile, an import while a vault is open in another tab, browsers
// that store no Blob, and messages about files and engines that cannot be read.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EDITS, picker, picture, says, settled, statusOf, trackNames, wait, wavFile } from './autosave.mjs';

const PASSWORD = 'correct horse';
const toast = (page, pattern) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#notice:not([hidden])')?.textContent || ''), pattern.source, { timeout: 20000 })
    .then(() => page.textContent('#notice'), async () => assert.match((await page.evaluate(() => document.querySelector('#notice')?.textContent)) || 'no message', pattern));
const settings = async (session) => {
  await session.page.goto('about:blank');
  await session.page.goto(session.origin + '/#/settings');
  await session.page.waitForSelector('#profile-import', { state: 'attached' });
  return session.page;
};
const exportProfile = async (session) => {
  const page = await settings(session);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-profile"]')]);
  return { backup: await readFile(await download.path()), message: await toast(page, /^Profile exported/) };
};
const importProfile = async (session, backup) => {
  const page = await settings(session);
  await Promise.all([page.waitForEvent('load'), page.setInputFiles('#profile-import', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(backup) })]);
  return toast(page, /^Profile imported/);
};
const tab = async (session, tool, ready) => {
  const page = await session.context.newPage();
  await page.goto(`${session.origin}/#/tool/${tool}`);
  await page.waitForSelector(ready);
  return page;
};
// Runs in the page before its scripts. WebKit 27 answers a Blob in a private window with a failed request, WebKit 17 throws.
// `all`: the database takes nothing at all. `once`: only the first Blob is refused.
const refuseBlobs = ({ how, all, once }) => {
  let count = 0;
  for (const name of ['put', 'add']) {
    const store = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (value, ...key) {
      if ((!all && !(value instanceof Blob)) || (once && count++)) return store.call(this, value, ...key);
      if (how === 'throws') throw new DOMException('Failed to store record in an IDBObjectStore: BlobURLs are not yet supported.', 'DataCloneError');
      const request = store.call(this, 0, ...key);
      this.transaction.abort();
      return request;
    };
  }
};
// Runs in the page before its scripts: dropped files whose name begins with 'locked' cannot be read.
const lockFiles = () => {
  // Chromium does not show the class of a dropped file, so its first object gives the prototype.
  const entryOf = DataTransferItem.prototype.webkitGetAsEntry;
  DataTransferItem.prototype.webkitGetAsEntry = function () {
    const entry = entryOf.call(this), prototype = Object.getPrototypeOf(entry);
    if (entry.isFile && !prototype.isPatched) {
      const read = prototype.file;
      prototype.isPatched = true;
      prototype.file = function (done, failed) { return this.name.startsWith('locked') ? failed(new DOMException('no', 'NotReadableError')) : read.call(this, done, failed); };
    }
    return entry;
  };
};
const drop = async (page, files) => {
  const box = await page.locator('.file-select').first().boundingBox(), client = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, data: { items: [], files, dragOperationsMask: 1 } };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await client.send('Input.dispatchDragEvent', { type, ...at });
};
// The kinds of values in the database.
const storedKinds = (page) =>
  page.evaluate(async () => {
    const database = await new Promise((resolve) => { indexedDB.open('localkit-files', 1).onsuccess = ({ target }) => resolve(target.result); });
    const values = await new Promise((resolve) => { database.transaction('files').objectStore('files').getAll().onsuccess = ({ target }) => resolve(target.result); });
    database.close();
    return [...new Set(values.map((value) => (value instanceof Blob ? 'Blob' : value.bytes ? 'bytes' : 'note')))].filter((kind) => kind !== 'note');
  });

export const checks = [
  {
    tool: 'settings',
    name: 'a backup that is as large as what is stored is imported although the storage is full',
    async run({ open }) {
      // The first value gets as much shorter as the others together get longer.
      const keys = ['word-counter', 'csv-studio', 'json-formatter', 'markdown-editor', 'diff-checker', 'regex-tester', 'case-converter', 'slugify', 'line-sorter', 'base64-text'].map((id) => 'localkit:draft:' + id);
      const backup = Object.fromEntries(keys.map((key, i) => [key, JSON.stringify({ input: 'back ' + 'b'.repeat(i ? 250 : 150) })]));
      for (const free of [0, 5, 60, 400]) {
        const session = await open({ plainHttp: true }), page = await settings(session);
        await page.evaluate(([keys, free]) => {
          keys.forEach((key, i) => localStorage.setItem(key, JSON.stringify({ input: 'mine ' + 'm'.repeat(i ? 100 : 1500) })));
          const fits = (size) => { try { localStorage.setItem('localkit:draft:filler', JSON.stringify('x'.repeat(size))); return true; } catch { return false; } };
          let size = 0;
          for (let step = 4 << 20; step >= 1; step >>= 1) while (fits(size + step)) size += step;
          fits(size - free);
        }, [keys, free]);
        assert.equal(await importProfile(session, JSON.stringify(backup)), 'Profile imported.', `${free} characters free`);
        const held = await page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)?.trimEnd()])), keys);
        assert.deepEqual(held, backup, `${free} characters free`);
        await session.close?.();
      }
    },
  },
  {
    name: 'a backup names the damaged values that it does not hold',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await settings(session);
      await page.evaluate(() => Object.entries({ vault: '{"broken', 'vault-suite-blob': '{"v":1,"broken"', snippets: '42', scratchpad: '"fine"', 'autosave-image': 'nothing', 'widget:whiteboard': '"x"', 'widget:days-until': '7', 'clipboard-history': '{', usage: '{"a":"b"}', 'result-gallery': '[7,{}]' }).forEach(([key, text]) => localStorage.setItem('localkit:' + key, text)));
      const { backup, message } = await exportProfile(session);
      assert.match(message, /^Profile exported\. Not in the backup, because it is damaged in this browser: /);
      assert.doesNotMatch(message, /[“”]/);
      for (const part of ['Secure Notes', 'the Vault', 'snippets', 'a Studio project', 'the whiteboard', 'the days-until counter', 'the clipboard history', 'part of most used tools', 'part of results of an older version']) assert.ok(message.includes(part), `${part}: ${message}`);
      assert.deepEqual(['vault', 'vault-suite-blob', 'snippets', 'scratchpad'].filter((key) => JSON.parse(backup)['localkit:' + key]), ['scratchpad']);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'vault-suite',
    name: `the Vault and Secure Notes stay open in other tabs while a profile with the same vaults is imported${plainHttp ? ' over plain HTTP' : ''}`,
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp });
      let page = await session.openTool('vault-suite');
      await page.click('[data-create-open]');
      await page.fill('[data-new-master]', PASSWORD);
      await page.fill('[data-confirm-master]', PASSWORD);
      await page.click('[data-create]');
      await says(page, /Vault unlocked/);
      page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-create]');
      await page.waitForSelector('[data-open]');
      const { backup } = await exportProfile(session);
      const vault = await tab(session, 'vault-suite', '[data-master]'), notes = await tab(session, 'secure-notes', '[data-unlock]');
      await vault.fill('[data-master]', PASSWORD);
      await vault.click('[data-unlock]');
      await says(vault, /Vault unlocked/);
      await notes.fill('[data-pass]', PASSWORD);
      await notes.click('[data-unlock]');
      await notes.waitForSelector('[data-open]');
      for (let i = 0; i < 3; i++) await importProfile(session, backup);
      await wait(700);
      assert.deepEqual([await vault.locator('[data-vault-layout]').isVisible(), await notes.locator('[data-open]').isVisible()], [true, true], await statusOf(vault));
    },
  })),
  {
    tool: 'image-editor',
    name: 'a backup holds a picture of another profile that was not stored yet when its page was left',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('image-editor');
      // The files are never finished, so that leaving writes everything into one record.
      await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = () => {}; });
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'work.png', '#00a000'));
      await says(page, /^Loaded/);
      await wait(600);
      page = await settings(session);
      await page.evaluate(() => { localStorage.setItem('localkit:profiles', '["main","work"]'); localStorage.setItem('localkit:active-profile', '"work"'); });
      const { backup } = await exportProfile(session), profile = JSON.parse(backup);
      assert.ok(profile['localkit:autosave-image'], Object.keys(profile).join());
      assert.equal(profile.files.length, 1);
      // Nothing of it belongs to the profile that was active.
      assert.deepEqual(Object.keys(profile).filter((key) => key.startsWith('localkit:p:work:autosave')), []);
      const other = await open({ plainHttp: true });
      await importProfile(other, backup);
      await other.page.evaluate(() => localStorage.setItem('localkit:active-profile', '"main"'));
      await other.page.goto('about:blank');
      await says(await other.openTool('image-editor'), /^Restored/);
      // And it is still there in the profile that it was made in.
      await page.evaluate(() => localStorage.setItem('localkit:active-profile', '"main"'));
      await page.goto('about:blank');
      await says(await session.openTool('image-editor'), /^Restored/);
    },
  },
  {
    tool: 'image-editor',
    name: 'a backup names a project of another profile whose last changes are still in another tab',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('image-editor');
      await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = () => {}; });
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'work.png', '#00a000'));
      await says(page, /^Loaded/);
      await wait(500);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        localStorage.setItem('localkit:profiles', '["main","work"]');
        localStorage.setItem('localkit:active-profile', '"work"');
      });
      await wait(700);
      const other = await session.context.newPage(), { message } = await exportProfile({ page: other, origin: session.origin });
      assert.match(message, /^Profile exported\. The last changes of the project “.+” in Image Editor \(profile main\) are not in the backup/);
      assert.match(await statusOf(page), /^Loaded/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'a browser that stores no Blob asks before it closes a tab with a file that is not stored yet, and the project before stays',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.addInitScript(refuseBlobs, { how: 'throws' });
      const page = await session.openTool('audio-suite'), add = (name, seconds) => picker(page, '[data-add-tracks]').setInputFiles(wavFile(name, seconds));
      await add('first.wav', 1);
      await page.waitForFunction(() => document.querySelectorAll('[data-track-name]').length === 1);
      await settled(page, 'audio');
      // Reading the next file for the database never ends, and it is too large for localStorage.
      await page.evaluate(() => { File.prototype.slice = () => ({ arrayBuffer: () => new Promise(() => {}) }); });
      await add('second.wav', 80);
      await page.waitForFunction(() => document.querySelectorAll('[data-track-name]').length === 2);
      await page.click('body', { position: { x: 1, y: 1 } });
      await page.reload();
      assert.ok(session.log.some((line) => line.startsWith('dialog beforeunload')), session.log.join());
      await says(page, /^Restored/);
      assert.deepEqual(await trackNames(page), ['first']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'a file from disk is handed over when the tab closes, although the database refused a Blob once before',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.addInitScript(refuseBlobs, { how: 'fails', once: true });
      const page = await session.openTool('audio-suite');
      await wait(700);
      await page.evaluate(() => { File.prototype.slice = () => ({ arrayBuffer: () => new Promise(() => {}) }); });
      await picker(page, '[data-add-tracks]').setInputFiles(wavFile('first.wav', 1));
      await page.waitForFunction(() => document.querySelectorAll('[data-track-name]').length === 1);
      await wait(500);
      await page.click('body', { position: { x: 1, y: 1 } });
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await trackNames(page), ['first']);
      assert.deepEqual(session.log.filter((line) => /^(dialog beforeunload|pageerror)/.test(line)), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'in Safari a file from disk goes to its own place a moment after it was added, and is never handed over',
    async run({ open }) {
      // Only Safari knows GestureEvent. It reads a file from the database through the entry that it had first, so a file that the
      // next visit moves to another entry cannot be read any more.
      const session = await open({ plainHttp: true, init: () => {
        window.GestureEvent ??= class extends UIEvent {};
        window.puts = [];
        for (const name of ['put', 'add']) {
          const store = IDBObjectStore.prototype[name];
          IDBObjectStore.prototype[name] = function (value, key) {
            window.puts.push(value instanceof Blob ? 'file ' + key : value?.files?.some(({ data }) => data instanceof Blob) ? 'handed over' : 'other');
            return store.call(this, value, key);
          };
        }
      } });
      const page = await session.openTool('audio-suite');
      await wait(700);
      // As long as something happens in the Studio, the usual way to store waits. What Safari needs early comes between.
      await page.evaluate(() => { window.busy = setInterval(() => document.querySelector('#tool-widget [data-add-tracks]').dispatchEvent(new Event('input', { bubbles: true })), 220); });
      await picker(page, '[data-add-tracks]').setInputFiles(wavFile('first.wav', 1));
      await page.waitForFunction(() => document.querySelectorAll('[data-track-name]').length === 1);
      await page.waitForFunction(() => window.puts.some((put) => /^file .*audio-track-/.test(put)) && /"first"/.test(localStorage.getItem('localkit:autosave-audio')), null, { timeout: 4000 });
      assert.ok(!(await page.evaluate(() => window.puts)).includes('handed over'));
      await page.evaluate(() => clearInterval(window.busy));
      await page.click('body', { position: { x: 1, y: 1 } });
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await trackNames(page), ['first']);
      assert.deepEqual(session.log.filter((line) => /^(dialog beforeunload|pageerror)/.test(line)), []);
    },
  },
  ...[['image-editor', 'fails'], ['image-editor', 'throws'], ['audio-suite', 'fails'], ['pdf-suite', 'throws'], ['video-suite', 'fails']].map(([tool, how]) => ({
    tool,
    name: `the project in ${tool} is there after a reload when storing a Blob in the database ${how}`,
    timeout: 90000,
    async run({ open, fixtures }) {
      const session = await open({ plainHttp: true }), { studio, begin, edit, shown, after } = EDITS[tool];
      await session.page.addInitScript(refuseBlobs, { how });
      const page = await session.openTool(tool);
      await begin(page, await fixtures());
      await edit(page);
      await settled(page, studio);
      assert.deepEqual(await storedKinds(page), ['bytes']);
      await page.reload();
      await says(page, /^Restored/);
      assert.match(await shown(page), after);
      assert.equal(await page.locator('#storage-notice').count(), 0);
    },
  })),
  {
    tool: 'json-formatter',
    name: 'files stored as bytes appear in Your Files, in a backup and in Storage inventory',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.addInitScript(refuseBlobs, { how: 'fails' });
      const result = await session.runTool('json-formatter', { input: '{"kept":1}' });
      assert.match(result.text, /kept/);
      await session.page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').length);
      const { backup, message } = await exportProfile(session), [file] = JSON.parse(backup).files;
      assert.equal(message, 'Profile exported.');
      assert.match(Buffer.from(file.data, 'base64').toString(), /"kept": 1/);
      assert.match(file.type, /^(text\/plain|application\/json)/);
      await session.page.click('[data-action="storage-info"]');
      await session.page.waitForFunction(() => /your-files/.test(document.querySelector('.storage-row')?.parentElement.textContent));
    },
  },
  ...['fails', 'throws'].map((how) => ({
    tool: 'image-editor',
    name: `a browser that keeps no files says once that work has to be exported (storing ${how})`,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.addInitScript(refuseBlobs, { how, all: true });
      const page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'work.png', '#00a000'));
      await says(page, /^Loaded/);
      await page.waitForSelector('#storage-notice', { timeout: 15000 });
      assert.match(await page.textContent('#storage-notice'), /This browser keeps no files here.*Export your work/);
      await page.click('#storage-notice button');
      await page.locator('[data-add-text]').first().evaluate((node) => node.click());
      await wait(3000);
      assert.equal(await page.locator('#storage-notice').count(), 0);
    },
  })),
  {
    tool: 'folder-inspector',
    name: 'a dropped file that cannot be read is named, and the others are used',
    async run({ open }) {
      const root = await mkdtemp(join(tmpdir(), 'localkit-drop-'));
      try {
        await mkdir(join(root, 'folder'));
        for (const name of ['folder/inside.txt', 'folder/locked.txt', 'loose.txt', 'locked-too.txt']) await writeFile(join(root, name), name);
        const session = await open();
        await session.page.addInitScript(lockFiles);
        const page = await session.openTool('folder-inspector');
        await drop(page, ['folder', 'loose.txt', 'locked-too.txt'].map((name) => join(root, name)));
        const message = await toast(page, /could not read/);
        assert.match(message, /locked-too\.txt/);
        assert.match(message, /folder\/locked\.txt/);
        const shown = await page.textContent('[data-selected]');
        assert.match(shown, /inside\.txt/);
        assert.match(shown, /loose\.txt/);
        assert.doesNotMatch(shown, /locked/);
      } finally { await rm(root, { recursive: true, force: true }); }
    },
  },
  {
    tool: 'cbz-creator',
    name: 'a dropped file that cannot be read is named when nothing else fits',
    async run({ open }) {
      const root = await mkdtemp(join(tmpdir(), 'localkit-drop-'));
      try {
        await mkdir(join(root, 'texts'));
        for (const name of ['texts/a.txt', 'locked.png']) await writeFile(join(root, name), name);
        const session = await open();
        await session.page.addInitScript(lockFiles);
        const page = await session.openTool('cbz-creator');
        await drop(page, ['texts', 'locked.png'].map((name) => join(root, name)));
        assert.equal(await toast(page, /could not read/), 'The browser could not read locked.png. No other file fits here.');
      } finally { await rm(root, { recursive: true, force: true }); }
    },
  },
  {
    tool: 'javascript-playground',
    name: 'an error of a script with the name NetworkError is shown with its own words',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('javascript-playground');
      await page.locator('#tool-form [name=input]').fill("class NetworkError extends Error { constructor(m) { super(m); this.name = 'NetworkError'; } }\nconsole.log('before');\nthrow new NetworkError('timeout after 3 tries');");
      await page.click('#run');
      await page.waitForSelector('#result .error');
      assert.match(await page.textContent('#result .error'), /Uncaught NetworkError: timeout after 3 tries/);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'subscriptions-tracker',
    name: `entries that two tabs add in the same moment are both kept, also when one tab stands still or is closed${plainHttp ? ', over plain HTTP' : ''}`,
    timeout: 90000,
    async run({ open }) {
      const session = await open({ plainHttp }), tabs = [await session.openTool('subscriptions-tracker'), await tab(session, 'subscriptions-tracker', '[data-add]')];
      const names = () => tabs[1].evaluate(() => JSON.parse(localStorage.getItem('localkit:widget:subscriptions') || '[]').map(({ name }) => name).sort());
      const addAtOnce = async (texts, stillFor) => {
        for (const [i, page] of tabs.entries()) { await page.fill('#tool-widget [data-name]', texts[i]); await page.fill('#tool-widget [data-cost]', '1'); }
        const start = await tabs[0].evaluate(() => Date.now() + 200);
        await Promise.all(tabs.map((page, i) => page.evaluate(([time, still]) => {
          while (Date.now() < time);
          document.querySelector('#tool-widget [data-add]').click();
          for (const end = performance.now() + still; performance.now() < end;);
        }, [start, i ? 0 : stillFor])));
      };
      const wanted = [], hold = async (texts) => {
        wanted.push(...texts);
        for (let i = 0; i < 300 && (await names()).length < wanted.length; i++) await wait(100);
        await wait(500);
        assert.deepEqual(await names(), wanted.toSorted());
      };
      await addAtOnce(['a1', 'b1'], 6000);
      await hold(['a1', 'b1']);
      for (let round = 2; round < 7; round++) {
        await addAtOnce([`a${round}`, `b${round}`], 0);
        await tabs[0].close();
        await hold([`a${round}`, `b${round}`]);
        tabs[0] = await tab(session, 'subscriptions-tracker', '[data-add]');
      }
      // What was erased stays away.
      await addAtOnce(['a7', 'b7'], 0);
      await tabs[0].evaluate(() => { localStorage.removeItem('localkit:widget:subscriptions'); new BroadcastChannel('localkit-state').postMessage({ key: '*', page: 1 }); });
      await wait(1800);
      assert.deepEqual(await names(), []);
    },
  })),
  {
    tool: 'ocr-studio',
    name: 'a missing OCR script is explained in browsers with other words for it',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.route('**/ocr/worker.min.js', (route) => route.fulfill({ status: 404, body: '' }));
      // As Firefox reports it: without the address.
      await session.page.addInitScript(() => {
        const Original = Worker;
        window.Worker = class extends Original {
          set onerror(run) { super.onerror = (event) => { event.preventDefault(); run(new ErrorEvent('error', { message: 'NetworkError: A network error occurred.' })); }; }
        };
      });
      const page = await session.openTool('ocr-studio');
      await page.locator('#tool-form input[type=file]').first().setInputFiles(await picture(page, 'a.png', '#00a000'));
      await page.click('#run');
      await page.waitForSelector('#result .error');
      assert.match(await page.textContent('#result .error'), /OCR could not be loaded\. Check that the LocalKit server is running/);
    },
  },
  {
    tool: 'cursor-generator',
    name: 'a tool without its file asks for an image, not for a image',
    async run({ open }) {
      const session = await open(), page = await session.openTool('cursor-generator');
      await page.click('#run');
      await page.waitForSelector('#result .error');
      assert.match(await page.textContent('#result .error'), /Choose an image to continue\./);
    },
  },
];
