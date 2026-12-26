import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { engine } from '../other-browsers.mjs';

// A 2×2 PNG, and a vault that version 1.1.0 encrypted with the password 'correct horse'. It holds one entry and
// the Ed25519 key of RFC 8032, test 1.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');
const OLD_VAULT = '{"app":"localkit-backup","v":1,"salt":"AQIDBAUGBwgJCgsMDQ4PEA==","iv":"AQIDBAUGBwgJCgsM","data":"hRlxdz17eep+wmDnESBugZBWpfvvI1HUZlbn9tOXprawtJ1hYvyeK5d8zfrMrP7LMNqlFmOztDE6qAdVXHdOwK/eP6OJM2BQ/3hvxBuT4rSidrQH95jcBTZJKMvajd0WHUm2M42NTjDmH8TwojB0zBPU8PYoGv0Q1BNBrEsqOnGBfVJ0bTPMgy43982hl6+Jsti77eQ5Hifesf6xKtn+PNg+aTpyl1anxLKl9bpPECK0iEgvTa1IjBW6hocSv3Sq+RTfZ5Nl04k67HV9ghO7+UlqB/STgepLU3SsawF7pGPrNSVNKzviK3AcnK3srZqEyaqUo2y2/HPso290WDJkz2CUAYSXniCURjQ+F/CL9GlYYOa5+RqO6zE6OTMdtMkOgN4o8jNLCjJSt4xG19L3k2uDJMfvlZepY/GX3AHbx4Mm6Mo9cU/K2h9lGEoUBmnXUwZXEc27+C8FIjKrIGlY+ESiLobrPF+/DGz6v9V7drbiHl0wALYdenE8WyOIuAXA5D6QWA=="}';
const PASSWORD = 'correct horse';
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const textFile = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });

// All stored files as { name: size }, from private file storage and IndexedDB. The database also holds notes of the autosave.
const storedFiles = (page) =>
  page.evaluate(async () => {
    const found = {};
    if (navigator.storage?.getDirectory) {
      for await (const [name, handle] of (await navigator.storage.getDirectory()).entries()) {
        // LocalKit can delete a file or finish writing it at this moment.
        const file = await handle.getFile().catch(() => null);
        if (file) found[decodeURIComponent(name)] = file.size;
      }
    }
    const database = await new Promise((resolve) => {
      const request = indexedDB.open('localkit-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve) => {
      const request = database.transaction('files').objectStore('files').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resolve();
        if (cursor.value instanceof Blob) found[cursor.key] = Math.max(found[cursor.key] || 0, cursor.value.size);
        return cursor.continue();
      };
    });
    database.close();
    return found;
  });
const names = async (page) => Object.keys(await storedFiles(page));
// A file is stored a moment after its result is shown, or after it was chosen, and then entered in the list. This waits until `count` files are there.
const filesStored = async (page, count) => {
  let found = {};
  for (const end = Date.now() + 30000; Date.now() < end; await wait(100)) {
    found = await storedFiles(page);
    const lists = await page.evaluate(() => Object.keys(localStorage).filter((key) => /:(your-files|recent)$/.test(key)).map((key) => localStorage.getItem(key)).join());
    const ready = Object.keys(found).filter((name) => found[name] && (!/:(library|recent):/.test(name) || lists.includes(name.replace(/^.*?:(library|recent):/, ''))));
    if (ready.length >= count) return;
  }
  assert.fail(`${count} files should be stored, but there are only these: ${JSON.stringify(found)}`);
};
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const store = (page, values) =>
  page.evaluate((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, typeof value === 'string' ? value : JSON.stringify(value));
  }, values);
const openPage = async (session, route) => {
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/#/${route}`);
  await session.page.waitForSelector('#main > *');
  return session.page;
};
// Uses all of the 5 million characters that localStorage holds, except `free`.
const fillStorage = (page, free = 0) =>
  page.evaluate((room) => {
    localStorage.setItem('reserve', 'x'.repeat(room));
    for (let size = 1 << 20, index = 0; size >= 1; ) {
      try {
        localStorage.setItem('filler' + index++, 'x'.repeat(size));
      } catch {
        size >>= 1;
      }
    }
    localStorage.removeItem('reserve');
  }, free);
const toast = async (page, pattern) => {
  await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#notice:not([hidden])')?.textContent || ''), pattern.source).catch(async () => {
    assert.match((await page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent)) || 'no message', pattern);
  });
};
const downloadPath = async (page, press) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), press()]);
  return download.path();
};
const downloadOf = async (page, press) => readFileSync(await downloadPath(page, press));
const exportToFile = async (session, passphrase) => {
  const page = await openPage(session, 'settings');
  if (passphrase) await page.fill('[data-backup-pass]', passphrase);
  return downloadPath(page, () => page.click(`[data-action=export-profile${passphrase ? '-enc' : ''}]`));
};
const exportProfile = async (session, passphrase) => readFileSync(await exportToFile(session, passphrase));
// `backup` is a buffer, or a path for files above Playwright's limit of 50 MB.
const importProfile = async (session, backup, passphrase, reload = false) => {
  const page = await openPage(session, 'settings');
  if (passphrase) await page.fill('[data-backup-pass]', passphrase);
  await Promise.all([reload && page.waitForEvent('load', { timeout: 90000 }), page.setInputFiles('#profile-import', typeof backup === 'string' ? backup : { name: 'profile.json', mimeType: 'application/json', buffer: backup })]);
  return page;
};
const importAndReload = (session, backup, passphrase) => importProfile(session, backup, passphrase, true);
const widgetStatus = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source);
const createVault = async (session, password = PASSWORD) => {
  const page = await session.openTool('vault-suite');
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', password);
  await page.fill('[data-confirm-master]', password);
  await page.click('[data-create]');
  await widgetStatus(page, /Vault unlocked/);
  return page;
};
const unlockVault = async (session, password = PASSWORD) => {
  const page = await session.openTool('vault-suite');
  await page.fill('[data-master]', password);
  await page.click('[data-unlock]');
  await widgetStatus(page, /Vault unlocked/);
  return page;
};
const openImage = async (session) => {
  const page = await session.openTool('image-editor');
  await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => localStorage.getItem('localkit:autosave-image'));
  return page;
};
// The controls below `root` that the storage notice covers wherever the page and its panels are scrolled to.
const coveredControls = (page, root) =>
  page.evaluate((scope) => {
    const covered = (node) => {
      const box = node.getClientRects()[0];
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#storage-notice');
    };
    return [...document.querySelectorAll(`${scope} :is(button, a[href], input:not([type=file]), select, textarea, summary)`)]
      .filter((node) => node.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width > 3)
      .filter((node) => ['nearest', 'center', 'end', 'start'].every((block) => {
        node.scrollIntoView({ block, behavior: 'instant' });
        return covered(node);
      }))
      .map((node) => node.textContent.trim() || node.name || node.outerHTML.slice(0, 80));
  }, root);
// Changes the start of the text at once, as fast typing does.
const typeAtStart = (page, text) =>
  page.locator('#tool-widget textarea').first().evaluate((node, value) => {
    window.typedAt = Date.now();
    node.setRangeText(value, 0, 0);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
// Waits until a Studio has stored a large state, which is in a file of its own, with everything typed at the start.
const savedLarge = (page, studio) =>
  page.waitForFunction((key) => {
    const { inFile, savedAt } = JSON.parse(localStorage.getItem(key)) || {};
    return inFile && savedAt > (window.typedAt || 0);
  }, 'localkit:autosave-' + studio);
const dropFile = async (page, name, text) => {
  await page.evaluate(([file, content]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], file, { type: 'text/csv' }));
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, [name, text]);
  await page.waitForSelector('.drop-banner');
};
// Every access to browser storage fails, as with "block all cookies" in Chromium.
const blockStorage = () => {
  const deny = () => { throw new DOMException('Access is denied for this document.', 'SecurityError'); };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: deny });
  navigator.storage.getDirectory = async () => deny();
};
// The browser gives a Blob that cannot be read when it has no room for the bytes.
const noRoomForCopies = () => {
  window.Blob = class extends Blob {
    constructor(parts = [], options) {
      super(parts, options);
      if (parts.some((part) => part instanceof ArrayBuffer)) for (const name of ['slice', 'arrayBuffer', 'text']) this[name] = () => ({ arrayBuffer: async () => { throw new DOMException('No room.', 'NotReadableError'); } });
    }
  };
};
const addClips = async (page, files) => {
  await page.locator('[data-add-clips]').setInputFiles(files);
  await widgetStatus(page, /^Added/);
};
// Waits until Video Studio has stored these clips.
const clipsStored = async (page, list, key = 'autosave-video') => {
  await page.waitForFunction(([name, names]) => JSON.parse(localStorage.getItem('localkit:' + name))?.clips.map((clip) => clip.name).join() === names, [key, list.join()]).catch(() => {});
  assert.deepEqual((await stored(page, key)).clips.map((clip) => clip.name), list);
};
// The number of bytes behind each clip of the timeline, or the reason why it cannot be read.
// The player of Firefox and Safari gets some films with a few more bytes, which say how their colors are meant. Those count as `known`.
const clipSizes = async (page, ...known) => {
  const seen = await page.evaluate(async () => {
    const sizes = [];
    for (let index = 0; index < document.querySelectorAll('.clip-card').length; index++) {
      document.querySelectorAll('.clip-card')[index].click();
      sizes.push(await fetch(document.querySelector('[data-preview]').src).then(async (answer) => (await answer.blob()).size, (error) => error.message));
    }
    return sizes;
  });
  return engine ? seen.map((size) => known.find((one) => size >= one && size <= one + 8) ?? size) : seen;
};
const press = (page, selector) => page.locator(selector).first().evaluate((node) => node.click());
const setPreference = (page, name) => page.locator(`[data-preference=${name}]`).evaluate((node) => node.click());
// Opens a file, reopens its saved copy from Recent and from the File tray, and lets the tool read it each time.
const reopensCopies = async (session, options) => {
  const page = await openPage(session, 'settings');
  await setPreference(page, 'copies');
  const name = 'Übersicht März.csv', content = 'name;qty\nZürich;4\n';
  const sha = createHash('sha256').update(content).digest('hex');
  await session.openTool('file-hash');
  await page.locator('#tool-form input[type=file]').first().setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(content) });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:recent'))?.[0].saved);
  const [row] = await stored(page, 'recent');
  const reopened = async () => {
    await openPage(session, 'recent');
    await page.locator('[data-reopen]').first().click();
    await page.waitForFunction((text) => document.querySelector('.selected-files')?.textContent.includes(text), name);
    for (const time of ['first', 'second']) {
      // Whatever remember() stores has been stored by then.
      await wait(700);
      await page.click('#tool-form #run');
      await page.waitForFunction((hash) => document.querySelector('#result').textContent.includes(hash), sha).catch(async () => assert.fail(`${time} run: ${await page.locator('#result').innerText()}`));
      await page.evaluate(() => document.querySelector('#result').replaceChildren());
    }
    const rows = await stored(page, 'recent');
    assert.deepEqual(rows.map((entry) => entry.id), [row.id]);
    assert.equal((await names(page)).filter((file) => file.includes(name)).length, 1);
  };
  await reopened();
  await reopened();
  if (!options.plainHttp) {
    // The same row and copy as version 1.1.0 wrote them.
    await page.evaluate(async ({ id, text }) => {
      const directory = await navigator.storage.getDirectory();
      for await (const file of directory.keys()) await directory.removeEntry(file).catch(() => {});
      const writable = await (await directory.getFileHandle(encodeURIComponent(id), { create: true })).createWritable();
      await writable.write(text);
      await writable.close();
    }, { id: row.id, text: content });
    await store(page, { recent: [{ id: row.id, name, size: row.size, time: row.time, saved: true, tool: row.tool }] });
    await reopened();
  }
  await openPage(session, '');
  await page.locator('[data-tray-check]').first().check();
  await page.click('[data-action=tray-open]');
  await page.waitForURL(/#\/tool\/csv/);
  await wait(700);
  await page.click('#tool-form #run');
  await page.waitForFunction(() => /Zürich/.test(document.querySelector('#result').textContent)).catch(async () => assert.fail('tray: ' + (await page.locator('#result').innerText())));
  // Clearing the history in another tab does not take the file from the tool.
  if (options.init) return;
  const other = await session.context.newPage();
  await other.goto(session.origin + '/#/settings');
  other.on('dialog', (dialog) => dialog.accept());
  await other.click('[data-action=clear-history]');
  await toast(other, /History cleared\.$/);
  await page.evaluate(() => document.querySelector('#result').replaceChildren());
  await page.click('#tool-form #run');
  await page.waitForFunction(() => /Zürich/.test(document.querySelector('#result').textContent)).catch(async () => assert.fail('after clearing: ' + (await page.locator('#result').innerText())));
};

export const checks = [
  ...['clear-history', 'copies', 'remember'].map((how) => ({
    tool: 'settings',
    name: `LK-007 ${how === 'clear-history' ? 'Clear history' : `switching off "${how}"`} deletes only the copies of recent files`,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await openPage(session, 'settings');
      await setPreference(page, 'copies');
      await session.runTool('file-hash', { files: textFile('note.txt', 'recent copy') });
      await filesStored(session.page, 2);
      await openImage(session);
      await filesStored(session.page, 3);
      const before = await names(page);
      page = await openPage(session, 'settings');
      if (how === 'clear-history') await page.click('[data-action=clear-history]');
      else await setPreference(page, how);
      await wait(700);
      const after = await names(page);
      assert.deepEqual(before.filter((name) => !after.includes(name)).map((name) => /note\.txt~11~/.test(name)), [true], `before ${before}, after ${after}`);
      for (const row of await stored(page, 'your-files')) assert.ok(after.includes(row.blobId), `${row.name} is listed but not stored`);
      assert.equal(after.filter((name) => name.startsWith('main:autosave:image-layer-')).length, 1);
    },
  })),
  {
    tool: 'vault-suite',
    name: 'LK-008 the Vault stores a file of 1.5 MB and gives it back after a reload',
    async run({ open }) {
      const session = await open();
      let page = await createVault(session);
      const content = Buffer.alloc(1500000, 'abcdefg');
      await page.locator('[data-add-file]').setInputFiles({ name: 'big.bin', mimeType: 'application/octet-stream', buffer: content });
      await widgetStatus(page, /Stored big\.bin/);
      page = await unlockVault(session);
      const link = page.locator('[data-file-list] a[download], [data-file-list] button', { hasText: /download/i }).first();
      assert.ok((await downloadOf(page, () => link.evaluate((node) => node.click()))).equals(content));
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'settings',
    name: 'LK-008 an encrypted profile with a draft of 190,000 characters can be exported and imported',
    async run({ open }) {
      const session = await open();
      await openPage(session, 'settings');
      const draft = { input: 'é'.repeat(190000) };
      await store(session.page, { 'draft:json-formatter': draft });
      const backup = await exportProfile(session, 'secret123');
      assert.equal(JSON.parse(backup).app, 'localkit-backup');
      const other = await open();
      assert.deepEqual(await stored(await importAndReload(other, backup, 'secret123'), 'draft:json-formatter'), draft);
    },
  },
  {
    tool: 'secure-notes',
    name: 'LK-008 Secure Notes stores a note of 150,000 characters',
    async run({ open }) {
      const session = await open();
      let page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-create]');
      await page.fill('[data-title]', 'long');
      await page.fill('[data-body]', 'n'.repeat(150000));
      await page.click('[data-add]');
      await page.waitForSelector('.snippet-row');
      page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-unlock]');
      assert.equal((await page.locator('.snippet-row p').textContent()).length, 150000);
    },
  },
  ...['', 'secret123'].map((passphrase) => ({
    tool: 'settings',
    name: `LK-039 ${passphrase ? 'an encrypted' : 'a'} profile backup brings the stored files along`,
    async run({ open }) {
      const session = await open();
      await openPage(session, 'settings');
      await setPreference(session.page, 'copies');
      await session.runTool('file-hash', { files: textFile('Grüße.txt', 'recent copy') });
      await filesStored(session.page, 2);
      await openImage(session);
      await filesStored(session.page, 3);
      const before = await storedFiles(session.page);
      assert.ok(Object.keys(before).length >= 3, Object.keys(before).join());
      const backup = await exportProfile(session, passphrase);
      const other = await open({ plainHttp: Boolean(passphrase) });
      const page = await importAndReload(other, backup, passphrase);
      assert.deepEqual(await storedFiles(page), before);
      const rows = await stored(page, 'your-files');
      assert.ok(rows.length);
      await openPage(other, 'gallery');
      await page.waitForFunction(() => document.querySelector('[data-lib-download]')?.href.startsWith('blob:'));
      assert.equal(await page.locator('[data-lib-download]').first().evaluate(async (link) => (await (await fetch(link.href)).blob()).size), rows[0].size);
      await openPage(other, 'recent');
      await page.click('[data-reopen]');
      await page.waitForFunction(() => document.querySelector('.selected-files')?.textContent.includes('Grüße.txt'));
      await other.openTool('image-editor');
      await page.waitForFunction(() => /Restored your autosaved image/.test(document.querySelector('#tool-widget')?.textContent));
    },
  })),
  {
    tool: 'settings',
    name: 'LK-039 a backup without files leaves out what cannot be opened and says so',
    async run({ open }) {
      const session = await open();
      const row = (id, name) => ({ id, name, tool: 'json-formatter', toolName: 'JSON Formatter', time: 1766400000000, size: 5, mime: 'text/plain', blobId: 'main:' + id });
      const backup = {
        'localkit:favorites': '["json-formatter"]',
        'localkit:your-files': JSON.stringify([row('1766400000000-abc123', 'gone.txt'), { id: 'legacy-1', name: 'kept.txt', tool: 'json-formatter', time: 1, size: 4, mime: 'text/plain', text: 'text', blobId: null }]),
        'localkit:recent': JSON.stringify([{ id: 'a.txt~5~1766400000000', name: 'a.txt', size: 5, time: 1766400000000, saved: true, tool: 'file-hash' }]),
        'localkit:autosave-image': JSON.stringify({ doc: { w: 2, h: 2 }, layers: [{ id: 1, name: 'dot', kind: 'raster', hasCanvas: true }] }),
        'localkit:preferences': 'undefined',
      };
      const page = await importAndReload(session, Buffer.from(JSON.stringify(backup)));
      await toast(page, /1 file of Your Files and the project in Image Editor/);
      assert.deepEqual((await stored(page, 'your-files')).map((entry) => entry.name), ['kept.txt']);
      assert.equal((await stored(page, 'recent'))[0].saved, false);
      assert.equal(await stored(page, 'autosave-image'), null);
      assert.deepEqual(await stored(page, 'favorites'), ['json-formatter']);
    },
  },
  {
    tool: 'settings',
    name: 'LK-039 a large encrypted backup over plain HTTP: 45 MB are restored, the next 10 MB are left out and named',
    timeout: 240000,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await openPage(session, 'settings');
      await page.evaluate(async (sizes) => {
        const database = await new Promise((resolve) => {
          const request = indexedDB.open('localkit-files', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('files');
          request.onsuccess = () => resolve(request.result);
        });
        const rows = sizes.map((size, index) => ({ id: `176640000000${index}-abc123`, name: `file-${index}.bin`, tool: 'file-hash', time: 1766400000000 - index, size, mime: '', blobId: `main:176640000000${index}-abc123` }));
        for (const row of rows) {
          await new Promise((resolve) => {
            const transaction = database.transaction('files', 'readwrite');
            transaction.objectStore('files').put(new Blob([new Uint8Array(row.size).fill(row.size % 251)]), row.blobId);
            transaction.oncomplete = resolve;
          });
        }
        database.close();
        localStorage.setItem('localkit:your-files', JSON.stringify(rows));
      }, [45000000, 10000000]);
      const backup = await exportToFile(session, 'secret123');
      await toast(page, /without 1 stored file: a backup holds up to 50\.0 MB/);
      const other = await open({ plainHttp: true });
      await importAndReload(other, backup, 'secret123');
      assert.deepEqual(await storedFiles(other.page), { 'main:1766400000000-abc123': 45000000 });
      assert.deepEqual((await stored(other.page, 'your-files')).map((row) => row.name), ['file-0.bin']);
    },
  },
  {
    tool: 'settings',
    name: 'LK-039 importing keeps the files that are already in the list',
    async run({ open }) {
      const first = await open();
      await first.runTool('json-formatter', { input: '{"first":1}' });
      await filesStored(first.page, 1);
      const backup = await exportProfile(first);
      const second = await open();
      await second.runTool('json-formatter', { input: '{"second":22}' });
      await filesStored(second.page, 1);
      const own = await stored(second.page, 'your-files');
      const page = await importAndReload(second, backup);
      const rows = await stored(page, 'your-files');
      assert.equal(rows.length, own.length * 2);
      const files = await storedFiles(page);
      for (const row of rows) assert.equal(files[row.blobId], row.size);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'settings',
    name: `LK-039 importing a backup without files keeps the copies that are in this browser${plainHttp ? ' over plain HTTP' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp });
      const page = await openPage(session, 'settings');
      await setPreference(page, 'copies');
      await session.runTool('file-hash', { files: textFile('letter.txt', 'my letter') });
      await wait(700);
      await openPage(session, 'settings');
      await page.uncheck('[data-backup-files]');
      const backup = await downloadOf(page, () => page.click('[data-action=export-profile]'));
      await toast(page, /^Profile exported without \d stored files?\.$/);
      const before = await storedFiles(page);
      await importAndReload(session, backup);
      assert.deepEqual(await storedFiles(page), before);
      await openPage(session, 'recent');
      await page.click('[data-reopen]');
      await page.waitForFunction(() => document.querySelector('.selected-files')?.textContent.includes('letter.txt'));
      // Such a backup in another browser: the row stays, without a copy.
      const other = await open({ plainHttp });
      await importAndReload(other, backup);
      assert.deepEqual((await stored(other.page, 'recent')).map((row) => [row.name, row.saved]), [['letter.txt', false]]);
      assert.deepEqual(await storedFiles(other.page), {});
    },
  })),
  {
    tool: 'social-suite',
    name: 'LK-039 a picture of Social Studio that is not in the backup is named on export and import',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('social-suite');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-social'))?.hasSubject);
      await filesStored(page, 1);
      const whole = await exportProfile(session);
      await page.uncheck('[data-backup-files]');
      const without = await downloadOf(page, () => page.click('[data-action=export-profile]'));
      await toast(page, /^Profile exported without .*the picture in Social Studio\.$/);
      const other = await open();
      await importAndReload(other, without);
      await toast(other.page, /The backup does not contain .*the picture in Social Studio/);
      assert.equal((await stored(other.page, 'autosave-social')).hasSubject, false);
      await other.openTool('social-suite');
      await widgetStatus(other.page, /Restored your autosaved design/);
      await importAndReload(other, whole);
      await toast(other.page, /^Profile imported\.$/);
      assert.equal((await names(other.page)).filter((name) => name.includes('autosave:social')).length, 1);
      // Where the picture still is, it stays with the design, also for a backup of version 1.1.0, which has only its name.
      const old = JSON.parse(without);
      const { pictureSize, ...design } = JSON.parse(old['localkit:autosave-social']);
      assert.ok(pictureSize > 0);
      old['localkit:autosave-social'] = JSON.stringify(design);
      for (const backup of [without, Buffer.from(JSON.stringify(old))]) {
        await importAndReload(other, backup);
        assert.deepEqual(await stored(other.page, 'autosave-social'), design);
        assert.equal((await names(other.page)).filter((name) => name.includes('autosave:social')).length, 1);
      }
      // The same picture, opened in a third browser, has a file of its own there. The design uses that one.
      const third = await open();
      const last = await third.openTool('social-suite');
      await last.locator('#tool-widget input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
      await last.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-social'))?.hasSubject);
      await filesStored(last, 1);
      const { subjectFile } = await stored(last, 'autosave-social');
      await importAndReload(third, without);
      assert.deepEqual([(await stored(third.page, 'autosave-social')).subjectFile, (await stored(third.page, 'autosave-social')).hasSubject], [subjectFile, true]);
      await third.openTool('social-suite');
      await widgetStatus(third.page, /Restored your autosaved design/);
      await wait(1500);
      assert.equal((await stored(third.page, 'autosave-social')).hasSubject, true);
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-039 a design imported without its picture is not shown with the picture of another design',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const openDesign = async (name, file) => {
        const session = await open();
        const page = await session.openTool('social-suite');
        await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: readFileSync(join(folder, file)) });
        await page.locator('[data-caption]').fill('caption of ' + file);
        await page.waitForFunction((text) => { const saved = JSON.parse(localStorage.getItem('localkit:autosave-social')); return saved?.hasSubject && JSON.stringify(saved).includes(text); }, 'caption of ' + file);
        return session;
      };
      const first = await openDesign('logo.png', 'chart.png');
      await openPage(first, 'settings');
      await first.page.uncheck('[data-backup-files]');
      const backup = JSON.parse(await downloadOf(first.page, () => first.page.click('[data-action=export-profile]')));
      // The other picture has the same name.
      const second = await openDesign('logo.png', 'green.png');
      const { page } = second;
      const own = (await names(page)).filter((name) => name.includes('autosave:social'));
      assert.equal(own.length, 1);
      await importAndReload(second, Buffer.from(JSON.stringify(backup)));
      await toast(page, /The backup does not contain .*the picture in Social Studio/);
      assert.deepEqual((await names(page)).filter((name) => name.includes('autosave:social')), []);
      await second.openTool('social-suite');
      await widgetStatus(page, /Restored your autosaved design/);
      assert.equal(await page.inputValue('[data-caption]'), 'caption of chart.png');
      assert.doesNotMatch(await page.locator('[data-design-summary]').textContent(), /logo\.png/);
      // A backup of version 1.1.0 with a picture of another name.
      const third = await openDesign('green.png', 'green.png');
      const { pictureSize, ...design } = JSON.parse(backup['localkit:autosave-social']);
      await importAndReload(third, Buffer.from(JSON.stringify({ 'localkit:autosave-social': JSON.stringify(design) })));
      assert.equal((await stored(third.page, 'autosave-social')).hasSubject, false);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-039 clips that version 1.1.0 lost are named, and they do not stop the export of the profile',
    async run({ open, fixtures }) {
      const clip = readFileSync(join(await fixtures(), 'video.mp4'));
      const session = await open();
      const page = await openPage(session, 'settings');
      // Version 1.1.0 left the first clip readable, and of the second one an empty file and an entry without content.
      await page.evaluate(async (data) => {
        const directory = await navigator.storage.getDirectory();
        const write = async (name, content) => {
          const writable = await (await directory.getFileHandle(encodeURIComponent(name), { create: true })).createWritable();
          await writable.write(content);
          await writable.close();
        };
        await write('main:autosave:video-clip-0', await (await fetch(data)).blob());
        await write('moved', 'content');
        const lost = await (await directory.getFileHandle('moved')).getFile();
        await directory.removeEntry('moved');
        await directory.getFileHandle(encodeURIComponent('main:autosave:video-clip-1'), { create: true });
        const database = await new Promise((resolve) => {
          const request = indexedDB.open('localkit-files', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('files');
          request.onsuccess = () => resolve(request.result);
        });
        await new Promise((resolve) => {
          const transaction = database.transaction('files', 'readwrite');
          transaction.objectStore('files').put(lost, 'main:autosave:video-clip-1');
          // Firefox and WebKit refuse a file without content.
          transaction.oncomplete = transaction.onabort = resolve;
        });
        database.close();
      }, 'data:video/mp4;base64,' + clip.toString('base64')).catch((error) => assert.fail(error.message));
      const meta = (name) => ({ name, duration: 2, w: 160, h: 120, trimStart: 0, trimEnd: 2, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, mute: false, rot: 0, flipH: false, flipV: false, crop: null, text: null });
      await store(page, { 'autosave-video': { clips: [meta('first.mp4'), meta('second.mp4')], selected: 0, fields: {} } });
      const backup = await exportProfile(session);
      const other = await open({ plainHttp: true });
      await importAndReload(other, backup);
      for (const place of [session, other]) {
        await place.openTool('video-suite');
        await widgetStatus(place.page, /Restored your autosaved timeline\. The file of 1 clip is no longer stored/);
        assert.deepEqual(await clipSizes(place.page, clip.length), [clip.length]);
      }
    },
  },
  {
    tool: 'vault-suite',
    name: 'LK-054 the Vault says when browser storage is full, and its backup holds the unsaved entry',
    async run({ open }) {
      const session = await open();
      let page = await createVault(session);
      await fillStorage(page);
      await page.click('[data-add-entry]');
      await widgetStatus(page, /Browser storage is full\. Your last changes are kept only until this page closes/);
      assert.match(await page.locator('#storage-notice[role=alert]').textContent(), /Browser storage is full/);
      const backup = await downloadOf(page, () => page.click('[data-export-backup]'));
      await page.click('[data-change-pw-open]');
      await page.fill('[data-change-new]', 'another password');
      await page.fill('[data-change-confirm]', 'another password');
      await page.click('[data-change-go]');
      await widgetStatus(page, /The master password was not changed/);
      page = await unlockVault(session);
      const other = await open();
      await openPage(other, 'settings');
      await store(other.page, { 'vault-suite-blob': backup.toString() });
      page = await unlockVault(other);
      await widgetStatus(page, /1 entr/);
    },
  },
  ...[1280, 390].map((width) => ({
    tool: 'settings',
    name: `LK-054 no control stays out of reach under the storage notice in a window ${width} pixels wide`,
    timeout: 60000,
    async run({ open }) {
      const session = await open({ viewport: { width, height: 800 } });
      const page = await session.openTool('kanban-board');
      const height = () => page.evaluate(() => document.documentElement.scrollHeight);
      const before = await height();
      await fillStorage(page);
      await page.click('.favorite[data-star]');
      await page.waitForSelector('#storage-notice');
      // The notice keeps its place when the message above it goes.
      const top = (await page.locator('#storage-notice').boundingBox()).y;
      await page.waitForSelector('#notice', { state: 'hidden' });
      assert.equal((await page.locator('#storage-notice').boundingBox()).y, top);
      assert.deepEqual(await coveredControls(page, '.shell'), []);
      // The keyboard focus does not go under the notice either.
      await page.evaluate(() => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        const links = document.querySelectorAll('.related .card-link');
        window.scrollBy({ top: links[0].getBoundingClientRect().bottom - innerHeight + 20, behavior: 'instant' });
        links[0].focus();
      });
      assert.ok((await page.locator('.related .card-link').first().boundingBox()).y + 20 < top);
      if (width < 951) {
        await page.click('.menu-toggle');
        await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().left === 0);
        assert.deepEqual(await coveredControls(page, '.sidebar'), []);
      }
      for (const [tool, ready] of [['vault-suite', '[data-create-open]'], ['data-suite', '.data-side'], ['video-suite', '.video-side'], ['pdf-suite', '.pdf-side'], ['kanban-board', '.kanban-card, [data-card]']]) {
        await page.evaluate((id) => { location.hash = '#/tool/' + id; }, tool);
        await page.waitForSelector(ready);
        await wait(300);
        assert.deepEqual([tool, await coveredControls(page, '.shell')], [tool, []]);
      }
      await page.click('#storage-notice button');
      await page.waitForFunction((value) => document.documentElement.scrollHeight === value, before);
    },
  })),
  {
    tool: 'settings',
    name: 'LK-054 presets, favorites and settings are not claimed as saved when browser storage is full',
    async run({ open }) {
      const session = await open({ init: () => { window.prompt = () => 'mine'; } });
      const page = await session.openTool('json-minifier');
      await fillStorage(page);
      await page.fill('#tool-form [name=input]', '{"a":"' + 'x'.repeat(5000) + '"}');
      await page.click('[data-action=save-preset]');
      await toast(page, /Preset not saved\. Browser storage is full/);
      assert.deepEqual((await page.locator('#preset-select option').allTextContents()).filter((text) => text === 'mine'), []);
      assert.equal(await page.locator('#storage-notice').count(), 1);
      await page.click('.favorite[data-star="json-minifier"]');
      await toast(page, /Favorites were not changed/);
      assert.equal(await page.locator('.favorite[data-star="json-minifier"]').getAttribute('aria-pressed'), 'false');
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler')).forEach((key) => localStorage.removeItem(key)));
      await page.click('.favorite[data-star="json-minifier"]');
      await toast(page, /Saved to favorites/);
      assert.deepEqual(await stored(page, 'favorites'), ['json-minifier']);
    },
  },
  {
    tool: 'kanban-board',
    name: 'LK-054 a card that could not be stored is not listed',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('kanban-board');
      await fillStorage(page);
      await page.fill('[data-card]', 'a new card '.repeat(20));
      await page.click('[data-start]');
      await page.waitForFunction(() => /not added\. Browser storage is full/.test(document.querySelector('#tool-widget [role=status]').textContent));
      assert.equal(await page.locator('.kanban-card').count(), 1);
      assert.match(await page.inputValue('[data-card]'), /a new card/);
    },
  },
  {
    tool: 'data-suite',
    name: 'LK-054 Data Studio restores a sheet that is too large for localStorage',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('data-suite');
      const input = page.locator('input[type=file][data-open]').first();
      await input.setInputFiles({ name: 'small.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nsmall\n') });
      await page.waitForFunction(() => localStorage.getItem('localkit:autosave-data')?.includes('small'));
      const rows = Array.from({ length: 70000 }, (_, index) => `${index},row ${index},${'n'.repeat(85)}`);
      await input.setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name,note\n' + rows.join('\n')) });
      await page.waitForFunction(() => localStorage.getItem('localkit:autosave-data')?.includes('inFile'));
      assert.equal(await page.locator('#storage-notice').count(), 0);
      await session.openTool('data-suite');
      await page.waitForFunction(() => /Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
      const cell = page.locator('[data-cell-r="1"][data-cell-c="1"]').first();
      assert.equal(await cell.evaluate((node) => node.value ?? node.textContent), 'row 1');
      // A small workbook is stored in localStorage only. The large one stays as an earlier project until it is deleted, with its file.
      await page.locator('[data-menu-action="new-book"]').evaluate((node) => node.click());
      await page.locator('input[type=file][data-open]').first().setInputFiles({ name: 'small.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nsmall again\n') });
      await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('localkit:autosave-data') && localStorage.getItem(key).includes('small again')));
      await wait(300);
      assert.equal((await names(page)).filter((name) => name.includes(':autosave:')).length, 1);
      await page.locator('.earlier-projects > span', { hasText: 'big' }).locator('.icon-button').click();
      await page.waitForFunction(() => !document.querySelector('.earlier-projects').textContent.includes('big'));
      assert.deepEqual((await names(page)).filter((name) => name.includes(':autosave:')), []);
    },
  },
  ...[
    [400000, 'a reload', false], [400000, 'a reload', true], [400000, 'closing the tab', true], [400000, 'a profile switch', false],
    // Where the text does not fit into localStorage, a page that closes puts it into the database.
    [6000000, 'a reload', false], [400000, 'closing the tab', false, true], [400000, 'closing the tab', true, true],
  ].map(([size, how, plainHttp, full]) => ({
    tool: 'text-suite',
    name: `LK-054 words typed just before ${how} stay in a document of ${size.toLocaleString('en')} characters${full ? ', with localStorage nearly full' : ''}${plainHttp ? ', over plain HTTP' : ''}`,
    timeout: size > 1e6 ? 180000 : 90000,
    async run({ open }) {
      const session = await open({ plainHttp });
      let page = await session.openTool('text-suite');
      if (full) await fillStorage(page, 1000);
      const text = 'first line\n' + 'lorem ipsum '.repeat(size / 12);
      await page.locator('#tool-widget textarea').first().evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, text);
      await savedLarge(page, 'text');
      await typeAtStart(page, 'EARLIER ');
      await savedLarge(page, 'text');
      await typeAtStart(page, 'LAST ');
      if (how === 'a reload') await page.reload();
      else if (how === 'closing the tab') {
        // Nobody closes the tab before the word is there.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const next = await session.context.newPage();
        await page.close();
        page = next;
        await page.goto(session.origin + '/#/tool/text-suite');
      } else {
        await store(page, { profiles: ['main', 'work'], 'p:work:autosave-text': { text: 'work text' } });
        await page.evaluate(() => { location.hash = '#/settings'; });
        await Promise.all([page.waitForEvent('load'), page.selectOption('[data-profile-select]', 'work')]);
        await session.openTool('text-suite');
        await widgetStatus(page, /Restored/);
        assert.equal(await page.locator('#tool-widget textarea').first().inputValue(), 'work text');
        await store(page, { 'active-profile': '"main"' });
        await session.openTool('text-suite');
      }
      await widgetStatus(page, /Restored/);
      const restored = await page.locator('#tool-widget textarea').first().inputValue();
      assert.equal(restored.slice(0, 30), 'LAST EARLIER first line\nlorem ');
      assert.equal(restored.length, text.length + 13);
      assert.equal(await page.locator('#storage-notice').count(), 0);
      // The next change goes into the file again, and nothing is lost by it.
      await typeAtStart(page, 'MORE ');
      await savedLarge(page, 'text');
      await page.close();
      const last = await session.context.newPage();
      await last.goto(session.origin + '/#/tool/text-suite');
      await widgetStatus(last, /Restored/);
      assert.equal((await last.locator('#tool-widget textarea').first().inputValue()).slice(0, 15), 'MORE LAST EARLI');
    },
  })),
  {
    tool: 'data-suite',
    name: 'LK-054 the last change before a reload stays in large projects of Data, Vector and Document Studio',
    timeout: 90000,
    async run({ open }) {
      const change = (page, selector, value) =>
        page.locator(selector).first().evaluate((node, text) => {
          node.focus();
          node.value = text;
          for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
          node.blur();
        }, value);
      const session = await open();
      const page = await session.openTool('data-suite');
      const rows = Array.from({ length: 5000 }, (_, index) => `${index},row ${index},${'n'.repeat(60)}`);
      await page.locator('input[type=file][data-open]').first().setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name,note\n' + rows.join('\n')) });
      await savedLarge(page, 'data');
      const cell = '[data-cell-r="1"][data-cell-c="1"]';
      await change(page, cell, 'EDITED');
      await page.reload();
      await widgetStatus(page, /Restored/);
      assert.equal(await page.locator(cell).first().evaluate((node) => node.value ?? node.textContent), 'EDITED');

      await session.openTool('vector-suite');
      const paths = Array.from({ length: 20 }, (_, i) => `<path fill="#0a${i % 10}" d="M0 ${i} ${Array.from({ length: 1500 }, (_, j) => `L${j % 800} ${(j * i) % 600}`).join(' ')}"/>`);
      await page.locator('#tool-widget input[type=file][accept*=svg]').first().setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">${paths.join('')}</svg>`) });
      await savedLarge(page, 'vector');
      await page.locator('[data-board-w]').first().evaluate((node) => { node.value = '777'; });
      await page.locator('[data-apply-board]').first().evaluate((node) => node.click());
      await page.reload();
      await widgetStatus(page, /Restored/);
      assert.equal(await page.locator('[data-board-w]').first().inputValue(), '777');

      await session.openTool('document-suite');
      await change(page, '#tool-widget [data-notes]', 'note '.repeat(60000));
      await savedLarge(page, 'document');
      await change(page, '#tool-widget [data-doc-title]', 'CHANGED');
      await page.reload();
      await widgetStatus(page, /Restored/);
      assert.equal(await page.locator('#tool-widget [data-doc-title]').first().inputValue(), 'CHANGED');
      assert.equal((await page.locator('#tool-widget [data-notes]').first().inputValue()).length, 300000);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'text-suite',
    name: `LK-054 no notice about a full storage while file storage takes the autosave${plainHttp ? ' over plain HTTP' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp });
      const page = await session.openTool('text-suite');
      const area = page.locator('#tool-widget textarea').first();
      await area.fill('small text');
      await page.waitForFunction(() => localStorage.getItem('localkit:autosave-text')?.includes('small text'));
      await fillStorage(page, 200);
      await page.evaluate(() => {
        window.notices = [];
        new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => node.id === 'storage-notice' && window.notices.push(node.textContent)))).observe(document.body, { childList: true, subtree: true });
      });
      for (const word of ['one', 'two']) {
        await area.fill(word + ' ' + 'x'.repeat(20000));
        await wait(2000);
      }
      assert.deepEqual(await page.evaluate(() => window.notices), []);
      await session.openTool('text-suite');
      await widgetStatus(page, /Restored/);
      assert.match(await area.inputValue(), /^two x/);
    },
  })),
  {
    tool: 'text-suite',
    name: 'LK-054 an autosave that fits nowhere is reported',
    async run({ open }) {
      const session = await open({ init: () => {
        const full = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
        Storage.prototype.setItem = full;
        FileSystemFileHandle.prototype.createWritable = async () => full();
        IDBObjectStore.prototype.put = IDBObjectStore.prototype.add = full;
      } });
      const page = await session.openTool('text-suite');
      await page.locator('#tool-widget textarea').first().fill('text');
      await page.waitForSelector('#storage-notice');
      assert.match(await page.locator('#storage-notice').textContent(), /Browser storage is full/);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-054 a restored timeline can be reordered, changed and exported, and every clip keeps its own file',
    timeout: 90000,
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const [first, second] = ['video.mp4', 'video-sub.mp4'], size = Object.fromEntries([first, second].map((name) => [name, readFileSync(join(folder, name)).length]));
      const session = await open();
      const page = await session.openTool('video-suite');
      await addClips(page, [join(folder, first), join(folder, second)]);
      await clipsStored(page, [first, second]);
      await page.reload();
      await widgetStatus(page, /Restored/);
      await page.locator('.clip-card').nth(1).click();
      await press(page, '[data-clip-left]');
      await clipsStored(page, [second, first]);
      await press(page, '[data-clip-dup]');
      await clipsStored(page, [second, 'video-sub copy.mp4', first]);
      assert.deepEqual(await clipSizes(page, ...Object.values(size)), [size[second], size[second], size[first]]);
      // The copy shares the file of its clip.
      assert.deepEqual(Object.values(await storedFiles(page)).sort(), Object.values(size).sort());
      await page.reload();
      await widgetStatus(page, /Restored your autosaved timeline\.$/);
      assert.deepEqual(await clipSizes(page, ...Object.values(size)), [size[second], size[second], size[first]]);
      // Removing a clip keeps its file for Undo.
      await press(page, '[data-clip-del]');
      await clipsStored(page, [second, 'video-sub copy.mp4']);
      await page.locator('body').press('Control+z');
      await clipsStored(page, [second, 'video-sub copy.mp4', first]);
      assert.deepEqual(await clipSizes(page, ...Object.values(size)), [size[second], size[second], size[first]]);
      await press(page, '[data-export]');
      await page.waitForFunction(() => /^Export(ed| failed)/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 60000 });
      assert.match(await page.locator('[data-export-status]').textContent(), /^Exported/);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-054 files that a timeline no longer needs are deleted, and a new project keeps only its own',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const session = await open({ plainHttp: true });
      const page = await session.openTool('video-suite');
      const video = async () => (await names(page)).filter((name) => /:video\d*-clip-/.test(name)).length;
      await addClips(page, [join(folder, 'video.mp4'), join(folder, 'video-sub.mp4')]);
      await clipsStored(page, ['video.mp4', 'video-sub.mp4']);
      // The project before stays as an earlier project, with its two files, until it is deleted.
      await press(page, '[data-create-go]');
      await addClips(page, [join(folder, 'video.mp4')]);
      await clipsStored(page, ['video.mp4'], 'autosave-video2');
      await press(page, '[data-clip-dup]');
      await clipsStored(page, ['video.mp4', 'video copy.mp4'], 'autosave-video2');
      assert.equal(await video(), 3);
      await page.locator('.earlier-projects .icon-button').click();
      await page.waitForFunction(() => !localStorage.getItem('localkit:autosave-video'));
      await wait(300);
      assert.equal(await video(), 1);
      await page.reload();
      await widgetStatus(page, /Restored your autosaved timeline\.$/);
      assert.equal((await clipSizes(page)).length, 2);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-054 a source file that changes on disk before it is stored is reported, and the stored timeline stays',
    async run({ open, fixtures }) {
      const folder = await fixtures(), own = mkdtempSync(join(tmpdir(), 'localkit-source-'));
      try {
        const clip = join(own, 'mine.mp4');
        copyFileSync(join(folder, 'video.mp4'), clip);
        utimesSync(clip, 1.7e9, 1.7e9); // Chromium compares whole seconds.
        const session = await open({ init: () => {
          const make = FileSystemFileHandle.prototype.createWritable;
          FileSystemFileHandle.prototype.createWritable = async function (...values) { await window.changed; return make.apply(this, values); };
        } });
        const page = await session.openTool('video-suite');
        await addClips(page, [join(folder, 'video.mp4')]);
        await clipsStored(page, ['video.mp4']);
        // The clip is stored only after its file has changed.
        await page.evaluate(() => { window.changed = new Promise((resolve) => { window.fileChanged = resolve; }); });
        await addClips(page, [clip]);
        await page.locator('.clip-card').nth(1).waitFor();
        writeFileSync(clip, 'changed');
        await page.evaluate(() => window.fileChanged());
        // For Safari a small file is read as soon as it is chosen, so nothing is lost there.
        const isRead = await page.evaluate(() => 'GestureEvent' in window), { length } = readFileSync(join(folder, 'video.mp4'));
        if (isRead) await clipsStored(page, ['video.mp4', 'mine.mp4']);
        else {
          await page.waitForSelector('#storage-notice');
          assert.match(await page.locator('#storage-notice').textContent(), /^A file can no longer be read, because it was changed, moved or deleted\. Open it again\./);
        }
        await page.reload();
        await widgetStatus(page, /Restored your autosaved timeline\.$/);
        assert.deepEqual(await clipSizes(page, length), isRead ? [length, length] : [length]);
        assert.equal(await page.locator('#storage-notice').count(), 0);
        if (!isRead) assert.equal((await names(page)).length, 1);
      } finally {
        rmSync(own, { recursive: true, force: true });
      }
    },
  },
  {
    tool: 'word-counter',
    name: 'LK-054 a default tool for a dropped file type is not claimed as set when browser storage is full',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('word-counter');
      await fillStorage(page);
      await dropFile(page, 'x.csv', 'a,b\n1,2\n');
      await page.locator('[data-action=drop-default]').first().evaluate((node) => node.click());
      await toast(page, /^Not saved\. Browser storage is full/);
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler')).forEach((key) => localStorage.removeItem(key)));
      await page.locator('[data-action=drop-default]').first().evaluate((node) => node.click());
      await toast(page, /^Default for \.csv: /);
      assert.deepEqual(Object.keys((await stored(page, 'preferences')).defaultTools), ['csv']);
    },
  },
  ...['full', 'blocked'].map((how) => ({
    tool: 'settings',
    name: `LK-054 theme, size and other switches work until the page closes when browser storage is ${how}`,
    async run({ open }) {
      const session = await open(how === 'blocked' ? { init: blockStorage } : {});
      const page = await openPage(session, 'settings');
      if (how === 'full') await fillStorage(page);
      const reason = how === 'full' ? /^Not saved\. Browser storage is full\. The change lasts until you close this page/ : /^Not saved\. This browser does not let LocalKit store data\. The change lasts/;
      const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
      const before = await theme();
      await page.locator('[data-action=theme]').first().click();
      await toast(page, reason);
      assert.notEqual(await theme(), before);
      await page.selectOption('[data-preference=theme]', before);
      assert.equal(await theme(), before);
      await page.selectOption('[data-preference=uiScale]', '125');
      await page.selectOption('[data-preference=motion]', 'reduce');
      assert.equal(await page.inputValue('[data-preference=uiScale]'), '125');
      await page.evaluate(() => { location.hash = '#/tool/json-formatter'; });
      await page.waitForSelector('#tool-form');
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.waitForSelector('[data-preference=uiScale]');
      assert.deepEqual([await page.inputValue('[data-preference=uiScale]'), await page.inputValue('[data-preference=motion]')], ['125', 'reduce']);
      if (how === 'blocked') return;
      // As soon as there is room, the settings are stored.
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler')).forEach((key) => localStorage.removeItem(key)));
      await store(page, { 'draft:json-formatter': { input: 'text' } });
      await page.click('[data-action=storage-info]');
      await page.locator('.storage-row', { hasText: 'draft:json-formatter' }).locator('button').click();
      await toast(page, /Deleted draft/);
      const { theme: storedTheme, uiScale, motion } = await stored(page, 'preferences');
      assert.deepEqual([storedTheme, uiScale, motion], [before, '125', 'reduce']);
    },
  })),
  {
    tool: 'settings',
    name: 'LK-055 erasing or listing the main profile leaves other profiles alone, and the dialog names it',
    async run({ open }) {
      const session = await open();
      let page = await openPage(session, 'settings');
      await store(page, { favorites: ['json-formatter'], profiles: ['main', 'work'], 'p:work:favorites': ['pdf-merge'], 'p:work:vault-suite-blob': OLD_VAULT, 'p:work:your-files': [] });
      page = await openPage(session, 'settings');
      await page.click('[data-action=storage-info]');
      await page.waitForSelector('.storage-row');
      assert.doesNotMatch(await page.locator('#storage-info').textContent(), /work|profiles|vault/);
      await page.click('[data-action=erase]');
      await toast(page, /erased/);
      assert.match(session.log.join('\n'), /dialog confirm: .*the profile “main”/);
      assert.equal(await stored(page, 'favorites'), null);
      assert.deepEqual(await stored(page, 'p:work:favorites'), ['pdf-merge']);
      assert.equal(await page.evaluate(() => localStorage.getItem('localkit:p:work:vault-suite-blob')), OLD_VAULT);
      assert.deepEqual(await page.locator('[data-profile-select] option').allTextContents(), ['main', 'work']);
    },
  },
  {
    tool: 'settings',
    name: 'LK-055 "Erase all profiles" asks first, then deletes the data and files of every profile',
    async run({ open }) {
      const session = await open();
      await session.runTool('json-formatter', { input: '{"main":1}' });
      await filesStored(session.page, 1);
      await store(session.page, { profiles: ['main', 'work'], 'active-profile': '"work"' });
      await session.runTool('json-formatter', { input: '{"work":1}' });
      await filesStored(session.page, 2);
      const page = await openPage(session, 'settings');
      assert.equal(new Set((await names(page)).map((name) => name.split(':')[0])).size, 2);
      await page.click('[data-action=erase-all]');
      await toast(page, /All profiles erased/);
      assert.match(session.log.join('\n'), /dialog confirm: .*all profiles \(main, work\)/);
      assert.deepEqual(await names(page), []);
      assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => /:p:|active-profile|your-files/.test(key))), []);
    },
  },
  {
    tool: 'settings',
    name: 'LK-056 "Erase local data" deletes the stored files, also those that version 1.1.0 left behind',
    async run({ open }) {
      const session = await open();
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await wait(700);
      const page = await openPage(session, 'settings');
      await page.evaluate(async () => {
        const directory = await navigator.storage.getDirectory();
        for (const name of ['main:1766400000000-abc123', 'old.txt~3~1766400000000', 'gone:autosave:image-layer-0']) {
          const writable = await (await directory.getFileHandle(encodeURIComponent(name), { create: true })).createWritable();
          await writable.write('old');
          await writable.close();
        }
      });
      assert.ok((await names(page)).length >= 4);
      await page.click('[data-action=erase]');
      await toast(page, /Local data erased/);
      assert.deepEqual(await names(page), []);
    },
  },
  {
    tool: 'settings',
    name: 'LK-056 the storage inventory shows stored files and deletes them with their key',
    async run({ open }) {
      const session = await open();
      for (const [i, input] of ['{"a":1}', '{"a":2}'].entries()) {
        await session.runTool('json-formatter', { input });
        await filesStored(session.page, i + 1);
      }
      await openImage(session);
      await filesStored(session.page, 3);
      const page = await openPage(session, 'settings');
      await page.click('[data-action=storage-info]');
      const row = page.locator('.storage-row', { hasText: 'your-files' });
      assert.match(await row.textContent(), /2 files/);
      await row.locator('button').click();
      await toast(page, /Deleted your-files and its files/);
      await page.waitForSelector('.storage-row');
      assert.match((await names(page)).join(), /^main:autosave:image-layer-[^,]+$/);
      assert.equal(await row.count(), 0);
    },
  },
  {
    tool: 'settings',
    name: 'LK-056 deleting one key keeps what is typed in Settings, and the focus stays in the list',
    async run({ open }) {
      const session = await open();
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await filesStored(session.page, 1);
      const page = await openPage(session, 'settings');
      await page.selectOption('[data-preference=uiScale]', '110');
      const typed = { '[data-backup-pass]': 'typed secret', '[data-drop-rules]': 'csv=csv-to-json', '[data-custom-json]': '[{"id":"mine"}]', '[data-service-name]': 'NAS' };
      for (const [selector, value] of Object.entries(typed)) await page.fill(selector, value);
      await page.uncheck('[data-backup-files]');
      await page.click('[data-action=storage-info]');
      for (const key of ['draft:json-formatter', 'preferences']) {
        const row = page.locator('.storage-row', { hasText: key });
        await row.locator('button').focus();
        await page.keyboard.press('Enter');
        await toast(page, new RegExp('Deleted ' + key));
        assert.equal(await row.count(), 0);
        for (const [selector, value] of Object.entries(typed)) assert.equal(await page.inputValue(selector), value, selector);
        assert.equal(await page.isChecked('[data-backup-files]'), false);
        assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'delete-storage-key');
      }
      await page.fill('[data-service-url]', 'https://nas.lan');
      await page.click('[data-action=add-service]');
      await toast(page, /Service added/);
      assert.equal(await page.inputValue('[data-service-name]'), '');
      assert.equal(await page.inputValue('[data-drop-rules]'), typed['[data-drop-rules]']);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-054 a second tab shows changed favorites, also when the message arrives before the new value',
    async run({ open }) {
      // The other tab reads the old list until the browser has told it about the change.
      const session = await open({ init: () => {
        const read = Storage.prototype.getItem;
        let arrived = false;
        window.addEventListener('storage', ({ key }) => { arrived ||= key === 'localkit:favorites'; });
        Storage.prototype.getItem = function (key) { return key === 'localkit:favorites' && !arrived ? null : read.call(this, key); };
      } });
      const page = await session.openTool('json-formatter');
      const other = await session.context.newPage();
      await other.goto(session.origin + '/#/favorites');
      await other.waitForSelector('#main > *');
      for (const count of [1, 0, 1]) {
        await page.click('.favorite[data-star="json-formatter"]');
        await other.waitForFunction((stars) => document.querySelectorAll('#main [data-star="json-formatter"]').length === stars, count).catch(() => assert.fail(`the other tab does not show ${count} favorites`));
      }
      // Its next change keeps the list of the first tab.
      await other.goto(session.origin + '/#/tool/word-counter');
      await other.click('.favorite[data-star="word-counter"]');
      assert.deepEqual(await stored(other, 'favorites'), ['word-counter', 'json-formatter']);
    },
  },
  {
    tool: 'settings',
    name: 'LK-056 deleting the recipe draft empties the Recipes page, in this tab and in another one',
    async run({ open }) {
      const session = await open();
      const page = await openPage(session, 'recipes');
      const goTo = async (tab, route, selector) => {
        await tab.evaluate((hash) => { location.hash = hash; }, '#/' + route);
        await tab.waitForSelector(selector);
      };
      const first = '[data-step-tool="0"]';
      const draft = async () => {
        await goTo(page, 'recipes', first);
        await page.selectOption(first, 'json-formatter');
        await page.fill('[data-recipe-draft-name]', 'my draft');
      };
      await draft();
      const other = await session.context.newPage();
      await other.goto(session.origin + '/#/recipes');
      await other.waitForSelector(first);
      assert.equal(await other.inputValue(first), 'json-formatter');
      const deleteKey = async (key) => {
        await goTo(page, 'settings', '[data-action=storage-info]');
        await page.click('[data-action=storage-info]');
        await page.locator('.storage-row', { hasText: key }).locator('button').click();
        await toast(page, new RegExp('Deleted ' + key));
      };
      await deleteKey('recipe-draft');
      await other.waitForFunction((selector) => document.querySelector(selector)?.value === '', first);
      await goTo(page, 'recipes', first);
      assert.deepEqual([await page.inputValue(first), await page.inputValue('[data-recipe-draft-name]')], ['', '']);
      // Deleting another key keeps the draft.
      await draft();
      await store(page, { 'draft:word-counter': { input: 'text' } });
      await deleteKey('draft:word-counter');
      await goTo(page, 'recipes', first);
      assert.equal(await page.inputValue(first), 'json-formatter');
      // Neither does it take a draft that another tab could not store.
      await other.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full.', 'QuotaExceededError'); }; });
      await other.selectOption(first, 'word-counter');
      await store(page, { 'draft:word-counter': { input: 'text' } });
      await deleteKey('draft:word-counter');
      await wait(300);
      assert.equal(await other.inputValue(first), 'word-counter');
    },
  },
  {
    tool: 'vault-suite',
    name: 'LK-057 a one-time password secret without a usable character is invalid',
    async run({ open }) {
      const session = await open();
      const page = await createVault(session);
      await page.click('[data-add-entry]');
      for (const [secret, code] of [['A', /invalid secret/], ['JBSWY3DPEHPK3PXP', /\d{6}/], ['-', /invalid secret/], ['====', /invalid secret/]]) {
        await page.fill('[data-f=totpSecret]', secret);
        await page.locator('[data-f=totpSecret]').blur();
        await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('[data-totp-list]').textContent), code.source);
      }
    },
  },
  {
    tool: 'vault-suite',
    name: 'LK-057 the Vault works over plain HTTP and opens in both directions',
    async run({ open }) {
      const lan = await open({ plainHttp: true });
      let page = await createVault(lan);
      await page.click('[data-add-entry]');
      await widgetStatus(page, /Entry added/);
      const made = await page.evaluate(() => localStorage.getItem('localkit:vault-suite-blob'));
      const local = await open();
      await openPage(local, 'settings');
      await store(local.page, { 'vault-suite-blob': made });
      await widgetStatus(await unlockVault(local), /1 entr/);
      // A vault of version 1.1.0, made with Web Crypto.
      await store(page, { 'vault-suite-blob': OLD_VAULT });
      page = await lan.openTool('vault-suite');
      await page.fill('[data-master]', 'wrong password');
      await page.click('[data-unlock]');
      await widgetStatus(page, /Wrong master password/);
      page = await unlockVault(lan);
      await page.fill('[data-sign-message]', 'sign me');
      await page.locator('[data-sign]').evaluate((node) => node.click());
      await page.waitForFunction(() => document.querySelector('[data-sign-out]').value);
      // Expected value from OpenSSL.
      assert.equal(await page.inputValue('[data-sign-out]'), '6Wq1+CcRktPwpZxtUqS9jKQIaJQzzkiduhytsEUcKvRNdL2xn7jEqLn5iLazSm7uEBWuC/qIddRKHmS3e861Aw==');
    },
  },
  {
    tool: 'secure-notes',
    name: 'LK-057 Secure Notes work over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-create]');
      await page.fill('[data-body]', 'hello');
      await page.click('[data-add]');
      await page.waitForSelector('.snippet-row');
      page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', 'wrong password');
      await page.click('[data-unlock]');
      await page.waitForFunction(() => /Wrong passphrase/.test(document.querySelector('#tool-widget').textContent));
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-unlock]');
      assert.equal(await page.locator('.snippet-row p').textContent(), 'hello');
    },
  },
  {
    tool: 'aes-cipher',
    name: 'LK-057 AES, known hosts, torrent and checksum tools give the same results over plain HTTP',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const key = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', iv = '101112131415161718191a1b1c1d1e1f';
      const results = [];
      for (const plainHttp of [false, true]) {
        const session = await open({ plainHttp });
        const run = async (id, values) => {
          const { error, text, stats } = await session.runTool(id, values);
          return { error, text, stats };
        };
        const all = [];
        for (const mode of ['CBC', 'GCM', 'CTR']) {
          const sealed = await run('aes-cipher', { mode: 'Encrypt ' + mode, input: 'Zürich at nine', key, iv });
          all.push(sealed, await run('aes-cipher', { mode: 'Decrypt ' + mode, input: sealed.text, key, iv: '' }));
          assert.equal(all.at(-1).text, 'Zürich at nine', all.at(-1).error);
        }
        all.push(await run('torrent-viewer', { files: folder + '/sample.torrent' }));
        all.push(await run('sums-verifier', { files: folder + '/sample.sha256', data: folder + '/alpha.txt' }));
        // Hashed by ssh-keygen -H.
        all.push(await run('known-hosts-hasher', { mode: 'Verify host', host: '192.168.1.61', entry: '|1|rubBoFy/r9JVJDKsdcfkYQX3gPM=|s6+LrBwH4NkYfmQ+qplqYi1d920=' }));
        assert.equal(all.at(-1).stats?.Match, 'Yes', all.at(-1).error);
        results.push(all);
      }
      assert.deepEqual(results[1], results[0]);
      assert.deepEqual(results[1].filter((result) => result?.error), []);
    },
  },
  {
    tool: 'openpgp-tool',
    name: 'LK-057 a tool that needs Web Crypto says so over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      assert.equal((await session.runTool('openpgp-tool')).error, 'This needs localhost or HTTPS.');
    },
  },
  {
    tool: 'aes-cipher',
    name: 'LK-648 LK-649 24-byte keys and key wrap work, and a wrong key is explained',
    async run({ open }) {
      const session = await open();
      const kek = '000102030405060708090a0b0c0d0e0f1011121314151617', key = '00112233445566778899aabbccddeeff';
      const wrapped = '96778b25ae6ca435f92b5b97c050aed2468ab8a17ad84e5d'; // RFC 3394, 4.2
      assert.equal((await session.runTool('aes-cipher', { mode: 'Wrap key', input: key, key: kek })).text, wrapped);
      assert.equal((await session.runTool('aes-cipher', { mode: 'Unwrap key', input: wrapped, key: kek })).text, key);
      const sealed = await session.runTool('aes-cipher', { mode: 'Encrypt GCM', input: 'text', key: kek });
      assert.equal((await session.runTool('aes-cipher', { mode: 'Decrypt GCM', input: sealed.text + '\n', key: kek })).text, 'text');
      assert.match((await session.runTool('aes-cipher', { mode: 'Decrypt GCM', input: sealed.text, key: 'ff' + kek.slice(2) })).error, /Wrong key/);
    },
  },
  {
    tool: 'settings',
    name: 'LK-331 encrypted profile backups work over plain HTTP and open on localhost and the other way round',
    async run({ open }) {
      const lan = await open({ plainHttp: true });
      await openPage(lan, 'settings');
      await store(lan.page, { favorites: ['pdf-merge'] });
      const fromLan = await exportProfile(lan, 'secret123');
      const local = await open();
      assert.deepEqual(await stored(await importAndReload(local, fromLan, 'secret123'), 'favorites'), ['pdf-merge']);
      const fromLocal = await exportProfile(local, 'other-secret');
      const second = await open({ plainHttp: true });
      const page = await importProfile(second, fromLocal, 'not the secret');
      await toast(page, /Wrong passphrase/);
      assert.equal(await stored(page, 'favorites'), null);
      assert.deepEqual(await stored(await importAndReload(second, fromLocal, 'other-secret'), 'favorites'), ['pdf-merge']);
    },
  },
  {
    tool: 'gallery',
    name: 'LK-335 files are kept in a browser that cannot write to private file storage',
    async run({ open }) {
      const session = await open({ init: () => { delete FileSystemFileHandle.prototype.createWritable; } });
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await wait(700);
      const page = session.page;
      const rows = await stored(page, 'your-files');
      const files = await page.evaluate(async () => {
        const left = [];
        for await (const name of (await navigator.storage.getDirectory()).keys()) left.push(name);
        return left;
      });
      assert.deepEqual(files, [], 'no empty files in private file storage');
      // What version 1.1.0 stored in such a browser: an empty private file, and the content in IndexedDB.
      await page.evaluate(async (name) => (await navigator.storage.getDirectory()).getFileHandle(encodeURIComponent(name), { create: true }), rows[0].blobId);
      await openPage(session, 'gallery');
      await page.waitForFunction(() => document.querySelector('[data-lib-download]')?.href.startsWith('blob:'));
      assert.equal(await page.locator('[data-lib-download]').first().evaluate(async (link) => (await (await fetch(link.href)).blob()).size), rows[0].size);
    },
  },
  ...[
    ['on localhost and over plain HTTP', [{}, { plainHttp: true }]], ['when the browser has no room for a copy in memory', [{ init: noRoomForCopies }]],
  ].map(([where, pages]) => ({
    tool: 'file-hash',
    name: `LK-336 a reopened copy has its own name, type and date, and the tool can read it more than once, ${where}`,
    timeout: 120000,
    async run({ open }) {
      for (const options of pages) await reopensCopies(await open(options), options);
    },
  })),
  {
    tool: 'file-inspector',
    name: 'LK-336 a file opened from Your Files stays readable after its row has left the full list',
    async run({ open }) {
      const session = await open();
      const page = await openPage(session, '');
      const row = { id: '1766400000000-abc123', name: 'oldest.zzz', tool: 'json-formatter', toolName: 'JSON Formatter', time: 1, size: 6, mime: '', blobId: 'main:library:1766400000000-abc123' };
      await page.evaluate(async (name) => {
        const writable = await (await (await navigator.storage.getDirectory()).getFileHandle(encodeURIComponent(name), { create: true })).createWritable();
        await writable.write('oldest');
        await writable.close();
      }, row.blobId);
      const others = Array.from({ length: 99 }, (_, index) => ({ id: 'x' + index, name: `x${index}.txt`, tool: 'json-formatter', time: 2, size: 1, mime: 'text/plain', text: 'x', blobId: null }));
      await store(page, { 'your-files': [...others, row] });
      await openPage(session, 'gallery');
      await page.locator(`[data-action=lib-open-with][data-id="${row.id}"]`).click();
      await page.click('[data-lib-target=file-inspector]');
      await page.waitForSelector('#tool-form #run');
      // File Inspector runs by itself, and its result pushes out the oldest row.
      await page.waitForFunction((name) => !localStorage.getItem('localkit:your-files').includes(name), row.name);
      await wait(700);
      assert.equal((await names(page)).includes(row.blobId), false);
      await page.evaluate(() => document.querySelector('#result').replaceChildren());
      await page.click('#tool-form #run');
      await page.waitForFunction(() => /oldest\.zzz/.test(document.querySelector('#result').textContent)).catch(async () => assert.fail(await page.locator('#result').innerText()));
    },
  },
  {
    tool: 'settings',
    name: 'LK-742 a profile that drops a copy leaves the copy of another profile alone',
    async run({ open }) {
      const session = await open();
      const page = await openPage(session, 'settings');
      const preferences = { theme: 'dark', remember: true, copies: true, drafts: true };
      // One row of the main profile as version 1.1.0 stored it, one as this version stores it.
      await page.evaluate(async () => {
        const writable = await (await (await navigator.storage.getDirectory()).getFileHandle(encodeURIComponent('old.txt~3~1766400000000'), { create: true })).createWritable();
        await writable.write('old');
        await writable.close();
      });
      const old = { id: 'old.txt~3~1766400000000', name: 'old.txt', size: 3, time: 1, saved: true, tool: 'file-hash' };
      await store(page, { preferences, recent: [old], 'p:kid:preferences': preferences, 'p:kid:recent': [old], profiles: ['main', 'kid'] });
      const shared = { ...textFile('shared.txt', 'the same file'), lastModified: 1766400000000 };
      const choose = async (file) => {
        await page.locator('#tool-form input[type=file]').first().evaluate((input, { name, text, lastModified }) => {
          const transfer = new DataTransfer();
          transfer.items.add(new File([text], name, { type: 'text/plain', lastModified }));
          input.files = transfer.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }, { name: file.name, text: file.buffer.toString(), lastModified: file.lastModified || 1766400000001 });
        await page.waitForFunction((name) => JSON.parse(localStorage.getItem((localStorage.getItem('localkit:active-profile') === '"kid"' ? 'localkit:p:kid:' : 'localkit:') + 'recent')).some((row) => row.name === name && row.saved), file.name);
      };
      await session.openTool('file-hash');
      await choose(shared);
      await store(page, { 'active-profile': '"kid"' });
      await session.openTool('file-hash');
      await choose(shared);
      for (let index = 0; index < 24; index++) await choose(textFile(`file-${index}.txt`, 'text ' + index));
      await wait(600);
      assert.equal((await stored(page, 'p:kid:recent')).length, 24);
      await store(page, { 'active-profile': '"main"' });
      for (const name of ['shared.txt', 'old.txt']) {
        await openPage(session, 'recent');
        await page.locator('.recent-row', { hasText: name }).locator('[data-reopen]').click();
        await page.waitForFunction((text) => document.querySelector('.selected-files')?.textContent.includes(text), name);
      }
    },
  },
  {
    tool: 'settings',
    name: 'LK-756 a profile with the wrong kind of data is refused, and such data no longer empties the home page',
    async run({ open }) {
      const session = await open();
      const bad = [
        [{ 'localkit:recent': '{}' }, /"recent" must be a list/],
        [{ 'localkit:favorites': '["json-formatter"]', 'localkit:your-files': '{"a":1}' }, /"your-files" must be a list/],
        [{ 'localkit:recent': '[null]' }, /"recent\[0\]" must be an object/],
        [{ 'localkit:p:work:preferences': '[]' }, /"preferences" must be an object/],
        [{ 'localkit:presets': '{"a"' }, /"presets" is not readable/],
        [{ 'localkit:preferences': '{"pinnedTools":[1]}' }, /"preferences\.pinnedTools\[0\]" must be text/],
        [{ 'localkit:preferences': '{"services":[{}]}' }, /"preferences\.services\[0\]\.name" must be text/],
        [{ 'localkit:preferences': '{"recipes":{}}' }, /"preferences\.recipes" must be a list/],
        [{ 'localkit:recipe-draft': '{}' }, /"recipe-draft\.steps" must be a list/],
        [{ 'localkit:habits': '{"list":1}' }, /"habits\.list" must be a list/],
        [{ 'localkit:budget': '[{}]' }, /"budget\[0\]\.label" must be text/],
        [{ 'localkit:kanban': '{"todo":1}' }, /"kanban\.todo" must be a list/],
        [{ other: '1' }, /not a LocalKit profile/],
        [[1], /not a LocalKit profile/],
      ];
      for (const [profile, message] of bad) {
        const page = await importProfile(session, Buffer.from(JSON.stringify(profile)));
        await toast(page, message);
        assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => /recent|your-files|:p:|presets/.test(key))), []);
        assert.equal(await stored(page, 'favorites'), null);
      }
      await store(session.page, { recent: '{}', history: '7', favorites: '{"a":1}', 'your-files': '{}' });
      const page = await openPage(session, '');
      assert.ok((await page.locator('#main').textContent()).length > 1000);
      await session.openTool('json-formatter');
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'settings',
    name: 'LK-756 pages open with damaged data that version 1.1.0 has stored, and use the part that is left',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      const service = { name: 'My NAS', url: 'http://nas.lan' };
      const cases = [
        ['', { preferences: { pinnedTools: {} } }], ['', { preferences: { recipes: {} } }], ['', { preferences: { services: [{}, service] } }, /My NAS/], ['', { preferences: { collections: { a: 5 } } }],
        ['recipes', { preferences: { recipes: [{}] } }], ['recipes', { 'recipe-draft': {} }], ['recipes', { 'recipe-draft': { steps: [null] } }], ['settings', { preferences: { dropRules: [{}], watchRules: 5 } }],
        ['tool/habit-tracker', { habits: { list: 1 } }], ['tool/budget-tracker', { budget: [{}] }], ['tool/countdown-board', { countdowns: [{}] }], ['tool/kanban-board', { kanban: { todo: 1 } }], ['tool/snippets', { snippets: [null] }],
        ['tool/vector-suite', { 'autosave-vector': { elements: [null], board: {} } }], ['tool/social-suite', { 'autosave-social': { state: {} } }],
      ];
      for (const [route, values, expected = /./] of cases) {
        await page.goto('about:blank');
        await page.goto(session.origin + '/healthz');
        await page.evaluate(() => localStorage.clear());
        await store(page, values);
        await (route.startsWith('tool/') ? session.openTool(route.slice(5)) : openPage(session, route));
        const where = `${route || 'home'} with ${JSON.stringify(values)}`;
        if (route.startsWith('tool/')) {
          await page.waitForFunction(() => document.querySelector('#tool-widget')?.innerText.trim().length > 15).catch(() => assert.fail(where + ': the tool area is empty'));
          assert.doesNotMatch(await page.locator('#tool-widget').textContent(), /failed to load/, where);
        } else assert.ok((await page.locator('#main').textContent()).length > 1000, where + ' is empty');
        assert.match(await page.locator('#main').textContent(), expected, where);
        assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), [], where);
      }
    },
  },
  {
    tool: 'settings',
    name: 'LK-757 an import that does not fit changes nothing and says why',
    async run({ open }) {
      const session = await open();
      const page = await openPage(session, 'settings');
      const before = { favorites: ['json-formatter'], 'your-files': [{ id: 'legacy-1', name: 'own.txt', tool: 'json-formatter', time: 1, size: 4, mime: 'text/plain', text: 'text', blobId: null }] };
      await store(page, before);
      await fillStorage(page, 3000);
      const row = { id: '1766400000000-abc123', name: 'new.txt', tool: 'json-formatter', time: 2, size: 3, mime: 'text/plain', blobId: 'main:1766400000000-abc123' };
      const backup = { 'localkit:favorites': '["pdf-merge"]', 'localkit:your-files': JSON.stringify([row]), 'localkit:presets': JSON.stringify({ a: { b: { input: 'x'.repeat(50000) } } }), files: [{ name: row.blobId, type: 'text/plain', data: 'bmV3' }] };
      await importProfile(session, Buffer.from(JSON.stringify(backup)));
      await toast(page, /not have enough space for this backup\. Nothing was imported/);
      for (const [key, value] of Object.entries(before)) assert.deepEqual(await stored(page, key), value);
      assert.equal(await stored(page, 'presets'), null);
      assert.deepEqual(await names(page), []);
    },
  },
  {
    tool: 'settings',
    name: 'an import into a full storage takes drafts that fit, and one that does not fit leaves all of them, also in other scripts',
    async run({ open }) {
      const text = (letter, length) => JSON.stringify({ input: letter.repeat(length) });
      // Chromium and Firefox count characters, WebKit bytes.
      for (const [rows, fitsCharacters, fitsBytes] of [
        [[['m', 300, 'b', 300]], true, true],
        [[['m', 1500, 'б', 150], ['д', 1000, 'b', 2350]], true, true],
        [[['m', 1500, 'б', 150], ['д', 1000, 'b', 2400]], false, true],
        [[['m', 1500, 'б', 1000], ['д', 400, 'b', 850]], true, false],
      ]) {
        const session = await open({ plainHttp: true }), page = await openPage(session, 'settings');
        const keys = ['word-counter', 'csv-studio'].slice(0, rows.length).map((tool) => 'localkit:draft:' + tool);
        const before = Object.fromEntries(rows.map(([letter, length], i) => [keys[i], text(letter, length)])), next = Object.fromEntries(rows.map(([, , letter, length], i) => [keys[i], text(letter, length)]));
        await page.evaluate((values) => { for (const key in values) localStorage.setItem(key, values[key]); }, before);
        await page.evaluate(() => localStorage.setItem('probe', 'x'.repeat(50)));
        await fillStorage(page);
        const fits = await page.evaluate(() => { try { localStorage.setItem('probe', 'б'.repeat(50)); return true; } catch { return false; } }) ? fitsCharacters : fitsBytes;
        await importProfile(session, Buffer.from(JSON.stringify(next)));
        await toast(page, fits ? /^Profile imported/ : /not have enough space for this backup\. Nothing was imported/);
        const now = await page.evaluate((names) => Object.fromEntries(names.map((key) => [key, localStorage.getItem(key).trimEnd()])), keys);
        assert.deepEqual(now, fits ? next : before);
      }
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-286 text typed just before a profile switch stays in its own profile',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      await store(page, { profiles: ['main', 'work'], 'p:work:autosave-text': { text: 'work text' } });
      await page.locator('#tool-widget textarea').first().fill('main text');
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.selectOption('[data-profile-select]', 'work');
      await page.waitForEvent('load');
      await wait(1500);
      assert.match(JSON.stringify(await stored(page, 'autosave-text')), /main text/);
      assert.match(JSON.stringify(await stored(page, 'p:work:autosave-text')), /work text/);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'subscriptions-tracker',
    name: `an imported or erased list stays while another tab changes the old one, and what is added there afterwards does too${plainHttp ? ', over plain HTTP' : ''}`,
    timeout: 60000,
    async run({ open }) {
      const session = await open({ plainHttp }), page = await openPage(session, 'settings'), other = await session.context.newPage();
      const item = (name) => ({ name, cost: 1, periodsPerYear: 12, label: 'monthly' }), key = 'widget:subscriptions';
      const listed = async () => ((await stored(page, key)) || []).map(({ name }) => name);
      await store(page, { [key]: [item('old')] });
      await other.goto(session.origin + '/#/tool/subscriptions-tracker');
      await other.waitForSelector('#tool-widget [data-add]');
      // Adds an entry every few milliseconds until it is told to stop. No name comes twice, because the texts would be the same.
      const addMany = () => other.evaluate(() => {
        window.added ??= 0;
        window.begin = window.added;
        window.adding = setInterval(() => {
          document.querySelector('#tool-widget [data-name]').value = `new ${++window.added}`;
          document.querySelector('#tool-widget [data-cost]').value = '1';
          document.querySelector('#tool-widget [data-add]').click();
        }, 7);
      });
      const stop = () => other.evaluate(() => { clearInterval(window.adding); return window.added; });
      const holds = async (first, last) => {
        await wait(1500);
        const names = await listed();
        assert.ok(!names.includes('old'), 'an entry from before is back');
        assert.deepEqual(names.slice(0, first.length), first);
        assert.equal(names.at(-1), `new ${last}`);
        assert.equal(new Set(names).size, names.length, 'an entry is there twice');
        // Entries from before the import are not in it, and none is missing after the first one that is.
        const numbers = names.slice(first.length).map((name) => Number(name.slice(4)));
        assert.ok(numbers[0] > 1, 'an entry from before is back');
        assert.deepEqual(numbers, Array.from({ length: last - numbers[0] + 1 }, (_, i) => numbers[0] + i));
      };
      const backup = JSON.stringify({ [`localkit:${key}`]: JSON.stringify([item('imported')]) });
      await addMany();
      await other.waitForFunction(() => window.added > window.begin + 20);
      await Promise.all([page.waitForEvent('load'), page.setInputFiles('#profile-import', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(backup) })]);
      await toast(page, /^Profile imported/);
      await holds(['imported'], await stop());

      await store(page, { [key]: [item('old')] });
      await page.reload();
      await page.click('[data-action="storage-info"]');
      await addMany();
      await other.waitForFunction(() => window.added > window.begin + 20);
      await page.click(`[data-action="delete-storage-key"][data-key="localkit:${key}"]`);
      await toast(page, /^Deleted /);
      await holds([], await stop());
    },
  })),
  // Without room the import ends before it replaces anything. Firefox finds out only while it writes, as here with `isLate`.
  ...[false, true].map((isLate) => ({
    tool: 'settings',
    name: `an import that does not fit leaves the list and the open Vault that other tabs have just changed${isLate ? ', also when that shows only while it writes' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp: true }), other = await open({ plainHttp: true }), key = 'widget:subscriptions';
      const theirs = await (await createVault(other, 'another password')).evaluate(() => localStorage.getItem('localkit:vault-suite-blob'));
      const vault = await createVault(session), list = await session.context.newPage(), settings = await session.context.newPage();
      await list.goto(session.origin + '/#/tool/subscriptions-tracker');
      await list.waitForSelector('#tool-widget [data-add]');
      await settings.goto(session.origin + '/#/settings');
      await settings.waitForSelector('#profile-import', { state: 'attached' });
      settings.on('dialog', (dialog) => dialog.accept());
      if (isLate) await settings.evaluate(() => {
        const { setItem } = Storage.prototype;
        Storage.prototype.setItem = function (name, value) {
          if (name === 'localkit:scratchpad') throw new DOMException('full', 'QuotaExceededError');
          return setItem.call(this, name, value);
        };
      });
      else await fillStorage(settings, 8000);
      await list.fill('#tool-widget [data-name]', 'mine');
      await list.fill('#tool-widget [data-cost]', '5');
      await list.click('#tool-widget [data-add]');
      await vault.click('[data-add-entry]');
      await widgetStatus(vault, /Entry added/);
      const before = await vault.evaluate(() => localStorage.getItem('localkit:vault-suite-blob'));
      const row = { name: 'from the backup', cost: 1, periodsPerYear: 12, label: 'monthly' };
      const backup = { [`localkit:${key}`]: JSON.stringify([row]), 'localkit:vault-suite-blob': theirs, 'localkit:scratchpad': JSON.stringify('x'.repeat(200000)) };
      await settings.setInputFiles('#profile-import', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
      await toast(settings, /not have enough space for this backup\. Nothing was imported/);
      // The tabs settle their changes within the first two seconds.
      await wait(2500);
      assert.deepEqual((await stored(settings, key)).map(({ name }) => name), ['mine']);
      assert.match(await list.locator('#tool-widget').innerText(), /mine/);
      assert.equal(JSON.parse(await vault.evaluate(() => localStorage.getItem('localkit:vault-suite-blob'))).salt, JSON.parse(before).salt);
      assert.ok(await vault.isVisible('[data-vault-layout]'), 'the Vault was locked: ' + await vault.locator('#tool-widget').innerText());
      assert.equal(await stored(settings, 'scratchpad'), null);
    },
  })),
  ...[true, false].map((isBack) => ({
    tool: 'vault-suite',
    name: isBack ? 'the open Vault stays open when an import in another tab has put the stored vault back' : 'the open Vault closes when an import in another tab has replaced the stored vault',
    async run({ open }) {
      const session = await open(), other = await open(), key = 'localkit:vault-suite-blob';
      const theirs = await (await createVault(other, 'another password')).evaluate((name) => localStorage.getItem(name), key);
      const vault = await createVault(session), settings = await session.context.newPage();
      await settings.goto(session.origin + '/healthz');
      // The old text arrives just after the page has worked out the key for the imported one.
      await vault.evaluate(([name, isBack]) => {
        const old = localStorage.getItem(name), { deriveBits } = SubtleCrypto.prototype;
        SubtleCrypto.prototype.deriveBits = async function (...values) {
          const bits = await deriveBits.apply(this, values);
          window.derived = true;
          if (isBack) setTimeout(() => localStorage.setItem(name, old + ' '), 20);
          return bits;
        };
      }, [key, isBack]);
      await settings.evaluate(([name, text]) => localStorage.setItem(name, text + ' '), [key, theirs]);
      await vault.waitForFunction(() => window.derived);
      if (isBack) {
        await wait(1500);
        assert.ok(await vault.isVisible('[data-vault-layout]'), 'the Vault was locked');
      } else await vault.waitForFunction(() => /another master password now/.test(document.querySelector('#tool-widget').innerText) && !document.querySelector('[data-vault-layout]')?.checkVisibility());
    },
  })),
  {
    tool: 'subscriptions-tracker',
    name: 'an entry that was added between two erasures does not come back when another tab adds one',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await openPage(session, 'settings'), key = 'widget:subscriptions', tabs = [];
      for (let i = 0; i < 2; i++) {
        tabs.push(await session.context.newPage());
        await tabs[i].goto(session.origin + '/#/tool/subscriptions-tracker');
        await tabs[i].waitForSelector('#tool-widget [data-add]');
      }
      await page.bringToFront();
      const listed = () => page.evaluate((name) => (JSON.parse(localStorage.getItem(name)) || []).map(({ name }) => name).join(), 'localkit:' + key);
      // Without the pauses of a user, because the tabs remember their changes for five seconds.
      const press = (tab, name) => tab.evaluate((text) => {
        document.querySelector('#tool-widget [data-name]').value = text;
        document.querySelector('#tool-widget [data-cost]').value = '1';
        document.querySelector('#tool-widget [data-add]').click();
      }, name);
      const add = async (tab, name) => { await press(tab, name); await page.waitForFunction(([key, name]) => localStorage.getItem(key)?.includes(name), ['localkit:' + key, name]); };
      const erase = async () => {
        await page.evaluate(() => document.querySelector('[data-action="storage-info"]').click());
        const button = `[data-action="delete-storage-key"][data-key="localkit:${key}"]`;
        await page.waitForSelector(button, { state: 'attached' });
        await page.evaluate((selector) => document.querySelector(selector).click(), button);
        await page.waitForFunction((name) => localStorage.getItem(name) === null, 'localkit:' + key);
      };
      await add(tabs[0], 'first');
      await erase();
      await add(tabs[0], 'between');
      await erase();
      await add(tabs[1], 'last');
      await wait(1500);
      assert.equal(await listed(), 'last');
    },
  },
  {
    tool: 'image-editor',
    name: 'in Safari a brush stroke is handed over right after it, and the files of a deleted layer go although nothing else was stored',
    async run({ open }) {
      // Only Safari knows GestureEvent, and it keeps nothing that a closing page hands over.
      const session = await open({ plainHttp: true, init: () => { window.GestureEvent = class extends UIEvent {}; } }), page = await session.openTool('image-editor');
      const colored = (color) => page.evaluate((fill) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 }), context = canvas.getContext('2d');
        context.fillStyle = fill;
        context.fillRect(0, 0, 300, 200);
        return canvas.toDataURL().split(',')[1];
      }, color).then((data) => ({ name: color.slice(1) + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }));
      // The project as it was handed over, with the number of its files, or null.
      const handedOver = () => page.evaluate(async () => {
        const database = await new Promise((resolve) => { const request = indexedDB.open('localkit-files', 1); request.onsuccess = () => resolve(request.result); });
        const record = await new Promise((resolve) => { const request = database.transaction('files').objectStore('files').get('main:autosave:image-leaving'); request.onsuccess = () => resolve(request.result); });
        database.close();
        return record && { savedAt: record.savedAt, files: record.files.length };
      });
      const files = async () => (await names(page)).filter((name) => /image-layer/.test(name)).length;
      const until = async (test, text) => { for (let i = 0; i < 300; i++, await wait(100)) if (await test()) return; assert.fail(text); };
      await page.locator('[data-open]').setInputFiles(await colored('#00a000'));
      await widgetStatus(page, /^Loaded/);
      await page.locator('#tool-widget [data-add-image-file]').setInputFiles(await colored('#0000c0'));
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
      await until(async () => (await files()) === 2, 'both layers should be stored');
      // The normal way to store takes no files as long as this holds.
      await page.evaluate(() => { const { toBlob } = HTMLCanvasElement.prototype; HTMLCanvasElement.prototype.toBlob = function (done, ...values) { window.held = () => toBlob.call(this, done, ...values); }; });
      const last = (await handedOver())?.savedAt || 0;
      await page.click('[data-tool="brush"]');
      const box = await page.locator('canvas[data-stage]').boundingBox();
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 4 });
      await page.mouse.up();
      await until(async () => { const record = await handedOver(); return record?.savedAt > last && record.files === 1; }, 'the stroke should be handed over');
      await page.waitForFunction(() => window.held);
      await page.evaluate(() => window.held());
      await until(async () => (await files()) === 2, 'the file of the layer before the stroke should go');
      await page.locator('[data-layer-foot="del"]').click();
      await until(async () => (await files()) === 1, 'the file of the deleted layer should go');
    },
  },
];
