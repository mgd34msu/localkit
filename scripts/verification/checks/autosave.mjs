// Autosave and restore in the Studios: what comes back after a reload or a closed tab, in a second tab, after opening
// another file, and what is left in browser storage.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openStudio } from '../studio.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const statusOf = (page) => page.evaluate(() => document.querySelector('#tool-widget [role=status]')?.textContent || '');
const says = async (page, pattern, timeout = 60000) => {
  await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source, { timeout })
    .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`));
};
const click = (page, selector, index = 0) => page.locator(selector).nth(index).evaluate((node) => node.click());
// Sets a field the way a user does who leaves it afterwards.
const setField = (page, selector, value) =>
  page.locator(selector).first().evaluate((node, text) => {
    node.focus();
    node.value = text;
    for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
    node.blur();
  }, value);
const picker = (page, selector) => page.locator(`#tool-widget ${selector}`).first();
const readFields = (page, selector) => page.locator(selector).evaluateAll((nodes) => nodes.map((node) => node.value));

// The stored files of a Studio as { name: size }, without the names of profile and kind. What a closing page has left
// counts while it holds files.
const filesOf = (page, studio) =>
  page.evaluate(async (start) => {
    const found = {};
    if (navigator.storage?.getDirectory) {
      for await (const [name, handle] of (await navigator.storage.getDirectory()).entries()) {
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
        if (!request.result) return resolve();
        const { key, value } = request.result;
        if (value instanceof Blob || value?.files?.length) found[key] = Math.max(found[key] || 0, value.size || 0);
        return request.result.continue();
      };
    });
    database.close();
    return Object.fromEntries(Object.entries(found).filter(([name]) => name.startsWith(start)).map(([name, size]) => [name.slice('main:autosave:'.length), size]));
  }, `main:autosave:${studio}`);
// The descriptions of all stored projects of a Studio as text.
const descriptions = (page, studio) =>
  page.evaluate((name) => Object.entries(localStorage).filter(([key]) => key.startsWith('localkit:autosave-' + name)).map(([key, text]) => key + text).sort().join('\n'), studio);
// Waits until a Studio has stored something and then changed nothing for a second.
const settled = async (page, studio, timeout = 60000) => {
  const now = async () => (await descriptions(page, studio)) + JSON.stringify(await filesOf(page, studio));
  await wait(1300);
  const end = Date.now() + timeout;
  for (let last = null, since = Date.now(); Date.now() < end; await wait(200)) {
    const text = await now();
    if (text !== last) [last, since] = [text, Date.now()];
    else if (Date.now() - since > 1000 && text !== '{}') return;
  }
  assert.fail('The autosave does not come to an end.');
};
// Fills a picture with one color, so that the test can recognise it.
const picture = async (page, name, color, width = 60, height = 40, mimeType = 'image/png') => {
  const data = await page.evaluate(([fill, w, h, type]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext('2d');
    context.fillStyle = fill;
    context.fillRect(0, 0, w, h);
    // Some noise, so that a large picture is a large file.
    for (let i = 0; i < 400; i++) { context.fillStyle = `hsl(${i * 7} 80% 50% / .02)`; context.fillRect((i * 131) % w, (i * 97) % h, w / 9, h / 9); }
    return canvas.toDataURL(type).split(',')[1];
  }, [color, width, height, mimeType]);
  return { name, mimeType, buffer: Buffer.from(data, 'base64') };
};
// A GIF with one color per frame.
const gifFile = async (page, name, count, width = 40, height = 30, delay = 10) => {
  const bytes = [...Buffer.from('GIF89a'), width & 255, width >> 8, height & 255, height >> 8, 0xf7, 0, 0];
  for (let i = 0; i < 256; i++) bytes.push(i, 255 - i, 128);
  for (let frame = 0; frame < count; frame++) {
    bytes.push(0x21, 0xf9, 4, 0, delay & 255, delay >> 8, 0, 0, 0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, 8);
    // Nine-bit codes: a clear code every 100 pixels keeps the code size.
    let bits = 0, held = 0;
    const data = [], put = (code) => { bits |= code << held; held += 9; while (held >= 8) { data.push(bits & 255); bits >>= 8; held -= 8; } };
    for (let i = 0; i < width * height; i++) { if (i % 100 === 0) put(256); put((frame * 5) % 256); }
    put(257);
    if (held) data.push(bits & 255);
    for (let at = 0; at < data.length; at += 255) { const part = data.slice(at, at + 255); bytes.push(part.length, ...part); }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return { name, mimeType: 'image/gif', buffer: Buffer.from(bytes) };
};
// A WAV file with one tone, so that its loudness and length tell the tracks apart.
const wavFile = (name, seconds, level = 0.5, rate = 44100) => {
  const samples = Math.round(seconds * rate), buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i / 16) * level * 32767), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer };
};
// Waits a moment for what the Studio draws after its message.
const looks = async (shown, page, expected, what) => {
  let now = await shown(page);
  for (let i = 0; i < 600 && !expected.test(now); i++) { await wait(100); now = await shown(page); }
  assert.match(now, expected, `${what}: ${now}`);
};
const pixel = (page, x, y) =>
  page.evaluate(([left, top]) => [...document.querySelector('#tool-widget canvas[data-stage]').getContext('2d').getImageData(left, top, 1, 1).data.slice(0, 3)].join(), [x, y]);
const paint = async (page, from, to) => {
  await page.click('[data-tool="brush"]');
  await page.evaluate(() => {
    for (const [selector, value] of [['[data-brush-size]', '20'], ['[data-brush-color]', '#ff0000']]) {
      const field = document.querySelector(selector);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const box = await page.locator('canvas[data-stage]').boundingBox();
  const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 4 });
  await page.mouse.up();
};
const annotate = async (page, text, at) => {
  await click(page, '[data-pdf-tool="text"]');
  await setField(page, '[data-anno-text]', text);
  await page.waitForFunction(() => document.querySelector('[data-page-info]').textContent.startsWith('Page') && document.querySelector('[data-inner]').offsetHeight);
  // The window of a Mac in a data center is lower than the page of the test.
  await page.evaluate(() => { const { top } = document.querySelector('[data-inner]').getBoundingClientRect(); if (top + 200 > innerHeight) scrollBy(0, top - 150); });
  const box = await page.locator('[data-inner]').boundingBox();
  await page.mouse.click(box.x + box.width * at, box.y + Math.min(box.height * at, 200));
  await page.waitForFunction((note) => [...document.querySelectorAll('.anno-text')].some((node) => node.textContent === note), text);
};
const annotations = (page) => page.locator('#tool-widget .anno-text').allTextContents();
const layerNames = (page) => readFields(page, '[data-layer-name]');
const trackNames = (page) => readFields(page, '[data-track-name]');
const clipNames = (page) => page.locator('[data-clip] strong').allTextContents();
const frameDelays = (page) => readFields(page, '.frame-card [data-delay]');
const pageCount = (page) => page.locator('[data-page-grid] .page-card').count();
const projects = (page) => page.locator('.earlier-projects:not([hidden]) .text-button').allTextContents();
const openProject = (page, words) => page.locator('.earlier-projects .text-button', { hasText: words }).first().click();

// For every Studio with files: how a project begins, one more edit, and what the user sees of it.
const EDITS = {
  'image-editor': {
    studio: 'image',
    begin: async (page) => { await picker(page, '[data-open]').setInputFiles(await picture(page, 'photo.png', '#00a000', 1600, 1200)); await says(page, /^Loaded/); },
    edit: (page) => paint(page, [0.3, 0.3], [0.6, 0.3]),
    shown: async (page) => (await pixel(page, 720, 360)).replace(/^2\d\d,.*/, 'red') + ' ' + (await layerNames(page)).join(),
    before: /^\d{1,2},1\d\d.* photo$/, after: /^red photo$/,
  },
  'pdf-suite': {
    studio: 'pdf',
    begin: async (page, folder) => { await picker(page, '[data-open]').setInputFiles(join(folder, 'sample.pdf')); await says(page, /^Loaded/); },
    edit: (page) => annotate(page, 'LAST NOTE', 0.3),
    shown: async (page) => (await annotations(page)).join(),
    before: /^$/, after: /^LAST NOTE$/,
  },
  'gif-editor': {
    studio: 'gif',
    begin: async (page) => { await picker(page, '[data-gif-file]').setInputFiles(await gifFile(page, 'a.gif', 4, 300, 200)); await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 4); },
    edit: (page) => setField(page, '.frame-card [data-delay="1"]', '770'),
    shown: async (page) => (await frameDelays(page)).join(),
    before: /^100,100,100,100$/, after: /^100,770,100,100$/,
  },
  'audio-suite': {
    studio: 'audio',
    begin: async (page) => { await picker(page, '[data-add-tracks]').setInputFiles([wavFile('one.wav', 2), wavFile('two.wav', 1)]); await says(page, /^Added/); },
    edit: (page) => setField(page, '#tool-widget [data-track-name="1"]', 'renamed'),
    shown: async (page) => (await trackNames(page)).join(),
    before: /^one,two$/, after: /^one,renamed$/,
  },
  'video-suite': {
    studio: 'video',
    begin: async (page, folder) => { await picker(page, '[data-add-clips]').setInputFiles(join(folder, 'video.mp4')); await says(page, /^Added/); await page.waitForSelector('.clip-card img'); },
    edit: (page) => setField(page, '#tool-widget [data-volume]', '40'),
    shown: async (page) => (await readFields(page, '#tool-widget [data-volume]')).join() + ' ' + (await clipNames(page)).join(),
    before: /^100 1\. video\.mp4$/, after: /^40 1\. video\.mp4$/,
  },
  'social-suite': {
    studio: 'social',
    begin: async (page) => { await picker(page, '[data-subject]').setInputFiles(await picture(page, 'subject.png', '#0000c0', 1500, 1100)); await says(page, /^Subject loaded/); },
    edit: (page) => setField(page, '#tool-widget [data-caption]', 'LAST WORDS'),
    shown: async (page) => (await readFields(page, '#tool-widget [data-caption]')).join() + ' ' + (await pixel(page, 20, 60)).replace(/^(\d+),(\d+),(\d+)$/, (all, red, green, blue) => (blue > 2 * red && blue > 2 * green ? 'blue' : all)),
    before: /^ blue$/, after: /^LAST WORDS blue$/,
  },
};
// Leaves the page in one of several ways and returns the page that shows the Studio again.
const LEAVE = {
  'a reload': async (session, page) => { await page.reload(); return page; },
  'closing the tab': async (session, page, tool) => {
    const next = await session.context.newPage();
    await page.close();
    await next.goto(`${session.origin}/#/tool/${tool}`);
    return next;
  },
  'going to another page and back': async (session, page, tool) => {
    await page.evaluate(() => { location.hash = '#/browse'; });
    await page.waitForFunction(() => !document.querySelector('#tool-widget'));
    await page.evaluate((id) => { location.hash = '#/tool/' + id; }, tool);
    return page;
  },
};

// Storing a file takes longer, as with large files or a slow disk.
const slowFiles = (milliseconds) => `{
  const later = () => new Promise((resolve) => setTimeout(resolve, ${milliseconds}));
  const make = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...values) { window.writes = (window.writes || 0) + 1; await later(); return make.apply(this, values); };
}`;
// Reading a stored file takes longer from now on.
const slowReads = (page, milliseconds) =>
  page.evaluate((time) => {
    const read = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function (...values) { await new Promise((resolve) => setTimeout(resolve, time)); return read.apply(this, values); };
  }, milliseconds);
// Reading a stored file waits until window.goOn() from now on.
const holdReads = (page) =>
  page.evaluate(() => {
    const read = FileSystemFileHandle.prototype.getFile, held = new Promise((resolve) => { window.goOn = resolve; });
    FileSystemFileHandle.prototype.getFile = async function (...values) { await held; return read.apply(this, values); };
  });
// Notes the length of every sound that the Studio decodes.
const noteSounds = () => {
  window.sounds = [];
  const decode = BaseAudioContext.prototype.decodeAudioData;
  // Not the 64 samples from which src/shared/sound.js learns how the browser reads sound
  BaseAudioContext.prototype.decodeAudioData = async function (...values) { const buffer = await decode.apply(this, values); if (buffer.duration > 0.1) window.sounds.push(Math.round(buffer.duration)); return buffer; };
};
const goTo = (page, route) => page.evaluate((hash) => { location.hash = hash; }, '#/' + route);
// Puts a file into Your Files the way the result of a tool gets there, and opens it from there.
const toLibrary = async (session, file) => {
  const page = await session.openTool('json-formatter');
  await page.evaluate(([name, type, data]) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type }));
    link.download = name;
    document.querySelector('#main').append(link);
    link.click();
  }, [file.name, file.mimeType, file.buffer.toString('base64')]);
  await page.waitForFunction((name) => localStorage.getItem('localkit:your-files')?.includes(name), file.name);
  await wait(500);
};
const openFromLibrary = async (page, tool) => {
  await goTo(page, 'gallery');
  await page.click('[data-action="lib-open-with"]');
  await page.click(`[data-lib-target="${tool}"]`);
  await page.waitForSelector('#tool-widget :not([data-studio-wait]) > [role=status]', { state: 'attached' });
};
const editor = (page) => page.locator('#tool-widget textarea').first();

export const checks = [
  ...Object.entries(EDITS).flatMap(([tool, { studio, begin, edit, shown, before, after }]) =>
    [...Object.entries(LEAVE), ...(['image-editor', 'audio-suite'].includes(tool) ? [['a reload over plain HTTP', LEAVE['a reload'], true]] : [])].map(([how, leave, plainHttp]) => ({
      tool,
      name: `${how.startsWith('going') ? 'LK-287' : 'LK-024'} the last edit in ${tool} is there after ${how}, and so is a project that was only just begun`,
      timeout: 90000,
      async run({ open, fixtures }) {
        const folder = await fixtures(), session = await open({ plainHttp });
        let page = await session.openTool(tool);
        await begin(page, folder);
        page = await leave(session, page, tool);
        await says(page, /^Restored/);
        await looks(shown, page, before, 'the new project');
        await settled(page, studio);
        await edit(page);
        await looks(shown, page, after, 'before leaving');
        page = await leave(session, page, tool);
        await says(page, /^Restored/);
        await looks(shown, page, after);
        await settled(page, studio);
        await page.reload();
        await says(page, /^Restored/);
        await looks(shown, page, after, 'at the visit after that');
        assert.ok(!Object.keys(await filesOf(page, studio)).some((name) => name.endsWith('-leaving')));
      },
    })),
  ),
  ...[
    ['text-suite', 'text', (page, word) => editor(page).fill(word), (page) => editor(page).inputValue()],
    ['document-suite', 'document', (page, word) => setField(page, '[data-doc-title]', word), async (page) => (await readFields(page, '[data-doc-title]')).join()],
    ['data-suite', 'data', (page, word) => setField(page, '[data-cell-r="0"][data-cell-c="0"]', word), async (page) => (await readFields(page, '[data-cell-r="0"][data-cell-c="0"]')).join()],
    ['vector-suite', 'vector', async (page, word) => {
      await click(page, '[data-vector-tool="rect"]');
      const box = await page.locator('canvas[data-stage]').boundingBox(), at = word === 'first' ? 40 : 200;
      await page.mouse.move(box.x + at, box.y + at);
      await page.mouse.down();
      await page.mouse.move(box.x + at + 80, box.y + at + 50, { steps: 4 });
      await page.mouse.up();
    }, async (page) => String(await page.locator('[data-el-row]').count())],
  ].map(([tool, studio, edit, shown]) => ({
    tool,
    name: `LK-287 the last edit in ${tool} is there after going to another page and back, and after a reload`,
    async run({ open }) {
      // The user is back before the wait for a pause in the edits is over, also on a busy computer.
      const session = await open({ init: () => { const start = window.setTimeout; window.setTimeout = (run, time, ...values) => start(run, time > 1000 ? time * 4 : time, ...values); } });
      const page = await session.openTool(tool);
      await edit(page, 'first');
      await settled(page, studio);
      const old = await shown(page);
      await edit(page, 'latest');
      const latest = await shown(page);
      assert.notEqual(latest, old);
      await LEAVE['going to another page and back'](session, page, tool);
      await says(page, /^Restored/);
      assert.equal(await shown(page), latest);
      await settled(page, studio);
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await shown(page), latest);
    },
  })),
  ...[false, true].map((plainHttp) => ({
    tool: 'text-suite',
    name: `LK-023 two tabs with Text Studio keep both documents${plainHttp ? ' over plain HTTP' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp });
      const first = await session.openTool('text-suite');
      await editor(first).fill('Tab A long document');
      await settled(first, 'text');
      const second = await session.context.newPage();
      await second.goto(session.origin + '/#/tool/text-suite');
      await says(second, /open in another tab/);
      assert.equal(await editor(second).inputValue(), '');
      await editor(second).fill('Tab B note');
      await editor(first).fill('Tab A long document, continued');
      await settled(second, 'text');
      await first.reload();
      await says(first, /^Restored/);
      assert.equal(await editor(first).inputValue(), 'Tab A long document, continued');
      await second.close();
      await first.close();
      const last = await session.context.newPage();
      await last.goto(session.origin + '/#/tool/text-suite');
      await says(last, /^Restored/);
      const texts = [await editor(last).inputValue()];
      // A tab that was closed without a word is asked first, which takes a second.
      await last.waitForSelector('.earlier-projects:not([hidden])');
      const others = await projects(last);
      assert.equal(others.length, 1);
      await openProject(last, 'Tab');
      await last.waitForFunction((text) => document.querySelector('#tool-widget textarea').value !== text, texts[0]);
      texts.push(await editor(last).inputValue());
      assert.deepEqual(texts.sort(), ['Tab A long document, continued', 'Tab B note']);
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-023 a tab whose project was replaced by another tab saves its own copy, with its pictures, and says so',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'mine.png', '#00a000'));
      await settled(page, 'image');
      // What a tab with version 1.1.0 does, or one that did not answer.
      await page.evaluate(() => localStorage.setItem('localkit:autosave-image', JSON.stringify({ doc: { w: 5, h: 5 }, activeId: 1, layers: [{ id: 1, name: 'other', kind: 'raster', x: 0, y: 0, visible: true, opacity: 1, blend: 'source-over', filter: {} }] })));
      await click(page, '[data-layer-foot="dup"]');
      const names = await layerNames(page);
      assert.equal(names.length, 2);
      await says(page, /Another tab has changed the saved project/);
      await settled(page, 'image');
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await layerNames(page), names);
      assert.match(await pixel(page, 30, 20), /^\d{1,2},1\d\d,/);
      assert.deepEqual(await projects(page), ['Open other, 5 × 5']);
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-023 the mark of a tab that has crashed does not lock its project',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      await editor(page).fill('after a crash');
      await settled(page, 'text');
      await page.reload();
      await says(page, /^Restored/);
      await goTo(page, 'browse');
      await settled(page, 'text');
      await page.evaluate(() => localStorage.setItem('localkit-open:main:text', 'gone'));
      await goTo(page, 'tool/text-suite');
      await says(page, /^Restored/);
      assert.equal(await editor(page).inputValue(), 'after a crash');
    },
  },
  ...[150, 1300, 1500, 1800, 2300].map((time) => ({
    tool: 'audio-suite',
    name: `LK-025 ${time} ms after a track was deleted, a reload keeps every name with its own sound`,
    async run({ open }) {
      const session = await open({ init: slowFiles(150) + `(${noteSounds})();` });
      const page = await session.openTool('audio-suite');
      const seconds = { first: 5, second: 2, third: 1 };
      await picker(page, '[data-add-tracks]').setInputFiles(Object.entries(seconds).map(([name, length]) => wavFile(name + '.wav', length)));
      await says(page, /^Added 3/);
      await settled(page, 'audio');
      await click(page, '[data-track-del]');
      await wait(time);
      await page.reload();
      await says(page, /^Restored/);
      const names = await trackNames(page);
      assert.ok(['first,second,third', 'second,third'].includes(names.join()), names.join());
      assert.deepEqual(await page.evaluate(() => window.sounds), names.map((name) => seconds[name]));
      assert.deepEqual(names, ['second', 'third'], 'the last edit');
    },
  })),
  {
    tool: 'audio-suite',
    name: 'LK-025 a crash that brings back an older list of tracks leaves every name with its own sound',
    async run({ open }) {
      const session = await open({ init: noteSounds });
      const page = await session.openTool('audio-suite');
      await picker(page, '[data-add-tracks]').setInputFiles([5, 2, 1].map((length) => wavFile(length + '.wav', length)));
      await says(page, /^Added 3/);
      await settled(page, 'audio');
      const older = await page.evaluate(() => localStorage.getItem('localkit:autosave-audio'));
      await click(page, '[data-track-del]');
      await settled(page, 'audio');
      await goTo(page, 'browse');
      await settled(page, 'audio');
      // Browsers write localStorage to disk later than files.
      await page.evaluate((text) => localStorage.setItem('localkit:autosave-audio', text), older);
      await goTo(page, 'tool/audio-suite');
      await page.reload();
      await says(page, /^Restored your autosaved session\.$/);
      const names = await trackNames(page);
      assert.deepEqual(await page.evaluate(() => window.sounds.map(String)), names);
      assert.deepEqual(names, ['2', '1']);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-025 a crash after a clip was removed brings back the shorter list, although Undo still holds the file',
    async run({ open, fixtures }) {
      const session = await open(), page = await session.openTool('video-suite');
      const buffer = await readFile(join(await fixtures(), 'video.mp4'));
      await picker(page, '[data-add-clips]').setInputFiles(['first', 'second'].map((name) => ({ name: name + '.mp4', mimeType: 'video/mp4', buffer })));
      await says(page, /^Added/);
      await settled(page, 'video');
      const older = await page.evaluate(() => localStorage.getItem('localkit:autosave-video'));
      await click(page, '[data-clip-del]');
      await settled(page, 'video');
      // Browsers write localStorage to disk later than files. After a crash the older text is there again.
      await page.addInitScript((text) => { if (!sessionStorage.getItem('crashed')) { sessionStorage.setItem('crashed', '1'); localStorage.setItem('localkit:autosave-video', text); } }, older);
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual((await clipNames(page)).map((name) => name.slice(3)), ['second.mp4']);
    },
  },
  ...['audio-suite', 'video-suite'].map((tool) => ({
    tool,
    name: 'LK-025 leaving deletes the files that only Undo held, and keeps those of a removal that was undone',
    async run({ open, fixtures }) {
      const audio = tool === 'audio-suite', studio = audio ? 'audio' : 'video', input = audio ? '[data-add-tracks]' : '[data-add-clips]';
      const session = await open(), page = await session.openTool(tool), shown = audio ? trackNames : async () => (await clipNames(page)).map((name) => name.slice(3, -4));
      const buffer = audio ? null : await readFile(join(await fixtures(), 'video.mp4'));
      const remove = () => click(page, audio ? '[data-track-del]' : '[data-clip-del]'), stored = async () => Object.keys(await filesOf(page, studio)).length;
      await picker(page, input).setInputFiles(['one', 'two', 'three'].map((name, i) => audio ? wavFile(name + '.wav', i + 1) : { name: name + '.mp4', mimeType: 'video/mp4', buffer }));
      await says(page, /^Added/);
      await settled(page, studio);
      await remove();
      await settled(page, studio);
      assert.equal(await stored(), 3, 'Undo needs the removed file');
      // Undo and leave at once: the file belongs to the project again.
      await click(page, '[data-menu-action="undo"]');
      await goTo(page, 'browse');
      await settled(page, studio);
      assert.equal(await stored(), 3, 'after a removal that was undone');
      await goTo(page, 'tool/' + tool);
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), ['one', 'two', 'three']);
      await remove();
      await settled(page, studio);
      await goTo(page, 'browse');
      await settled(page, studio);
      assert.equal(await stored(), 2, 'after leaving');
      await page.reload();
      await goTo(page, 'tool/' + tool);
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), ['two', 'three']);
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-025 LK-707 an imported older project is the one that opens, although a newer one was here',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'photo.png', '#00a000'));
      await says(page, /^Loaded/);
      await settled(page, 'image');
      await goTo(page, 'settings');
      const [download] = await Promise.all([page.waitForEvent('download'), click(page, '[data-action="export-profile"]')]);
      const backup = await readFile(await download.path());
      await session.openTool('image-editor');
      await says(page, /^Restored/);
      await paint(page, [0.2, 0.2], [0.8, 0.8]);
      await settled(page, 'image');
      assert.match(await pixel(page, 30, 20), /^2\d\d,/);
      await goTo(page, 'settings');
      await Promise.all([page.waitForEvent('load'), page.locator('#profile-import').setInputFiles({ name: 'profile.json', mimeType: 'application/json', buffer: backup })]);
      await session.openTool('image-editor');
      await says(page, /^Restored your autosaved image\.$/);
      assert.match(await pixel(page, 30, 20), /^\d{1,2},1\d\d,/);
      assert.equal(Object.keys(await filesOf(page, 'image')).length, 1);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-024 the browser asks before a tab closes while a very large file is not stored yet',
    async run({ open, fixtures }) {
      // The file only says that it is large.
      const session = await open({ init: slowFiles(3000) + `{
        const size = Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get;
        Object.defineProperty(Blob.prototype, 'size', { get() { return this instanceof File && this.name === 'video.mp4' ? 3e8 : size.call(this); } });
      }` });
      const page = await session.openTool('video-suite');
      await page.click('#tool-widget');
      await picker(page, '[data-add-clips]').setInputFiles(join(await fixtures(), 'video.mp4'));
      await says(page, /^Added/);
      const closed = page.waitForEvent('close');
      await page.close({ runBeforeUnload: true });
      await closed;
      assert.ok(session.log.some((line) => line.startsWith('dialog beforeunload')), session.log.join());
    },
  },
  ...[200, 1400, 2000].map((time) => ({
    tool: 'gif-editor',
    name: `LK-025 LK-492 ${time} ms after another GIF was opened, a reload brings back one of the two and never a mix`,
    async run({ open }) {
      const session = await open({ init: slowFiles(60) });
      const page = await session.openTool('gif-editor');
      const frames = () => page.locator('.frame-card').evaluateAll((cards) => cards.map((card) => `${card.querySelector('[data-delay]').value}:${card.querySelector('canvas').getContext('2d').getImageData(5, 5, 1, 1).data[0]}`));
      const shows = (count) => page.waitForFunction((number) => document.querySelectorAll('.frame-card').length === number, count);
      await picker(page, '[data-gif-file]').setInputFiles(await gifFile(page, 'a.gif', 5, 40, 30, 25));
      await shows(5);
      await settled(page, 'gif');
      const old = await frames();
      const other = await gifFile(page, 'b.gif', 12, 60, 30, 10);
      await picker(page, '[data-gif-file]').setInputFiles(other);
      await shows(12);
      await click(page, '[data-reverse]');
      const fresh = await frames();
      await wait(time);
      await page.reload();
      await says(page, /^Restored/);
      const now = await frames();
      assert.deepEqual(now, now.length === 5 ? old : fresh);
      assert.deepEqual(now, fresh, 'the last edit');
      assert.equal((await projects(page)).join(), 'Open a.gif, 5 frames');
      await openProject(page, 'a.gif');
      await shows(5);
      assert.deepEqual(await frames(), old);
    },
  })),
  ...[
    ['image-editor', 'image', 'LK-037 LK-084', '[data-open]', (page) => picture(page, 'old.png', '#00a000', 2000, 1500), (page) => picture(page, 'chosen.png', '#0000c0', 80, 80), layerNames, ['chosen'], ['old']],
    ['pdf-suite', 'pdf', 'LK-084', '[data-open]', 'sample.pdf', 'sample-form.pdf', async (page) => [await pageCount(page), ...(await annotations(page))], [1], [3, 'OLD NOTE']],
    ['gif-editor', 'gif', 'LK-493', '[data-gif-file]', (page) => gifFile(page, 'old.gif', 30), (page) => gifFile(page, 'chosen.gif', 3), async (page) => [await page.locator('.frame-card').count()], [3], [30]],
  ].map(([tool, studio, number, input, old, chosen, shown, expected, before]) => ({
    tool,
    name: `${number} a file opened from Your Files stays in ${tool} while the last project comes back slowly, and that project can be opened again`,
    timeout: 90000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open();
      const load = async (file) => (typeof file === 'string' ? { name: 'chosen.pdf', mimeType: 'application/pdf', buffer: await readFile(join(folder, file)) } : file(session.page));
      await session.openTool(tool);
      const file = await load(chosen), project = await load(old);
      await toLibrary(session, file);
      const page = await session.openTool(tool);
      await picker(page, input).setInputFiles(typeof old === 'string' ? join(folder, old) : project);
      await page.waitForFunction((text) => document.querySelector('#tool-widget').textContent.includes(text) || document.querySelector('[data-layer-name]') || document.querySelector('.frame-card'), 'Loaded');
      if (tool === 'pdf-suite') { await annotate(page, 'OLD NOTE', 0.3); await setField(page, '[data-stamp-watermark]', 'OLD DRAFT'); }
      await settled(page, studio);
      await slowReads(page, 150);
      await openFromLibrary(page, tool);
      await wait(6000);
      assert.deepEqual(await shown(page), expected);
      assert.doesNotMatch(await statusOf(page), /Restored/);
      if (tool === 'pdf-suite') assert.equal(await page.locator('[data-stamp-watermark]').inputValue(), '');
      assert.equal((await projects(page)).length, 1);
      await click(page, '.earlier-projects .text-button');
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), before);
      if (tool === 'pdf-suite') assert.equal(await page.locator('[data-stamp-watermark]').inputValue(), 'OLD DRAFT');
      assert.equal((await projects(page)).length, 1);
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-037 going back and forth between two projects without a pause keeps both within reach',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      for (const [name, color] of [['green.png', '#00a000'], ['blue.png', '#0000c0']]) {
        await picker(page, '[data-open]').setInputFiles(await picture(page, name, color));
        await says(page, /^Loaded/);
      }
      await page.waitForSelector('.earlier-projects:not([hidden]) .text-button');
      for (const time of [150, 0, 40, 300, 90, 10, 200, 0]) {
        await page.evaluate(() => document.querySelector('.earlier-projects .text-button')?.click());
        await wait(time);
      }
      await settled(page, 'image');
      const both = [...(await layerNames(page)), ...(await projects(page)).map((text) => text.split(/[ ,]/)[1])];
      assert.deepEqual(both.sort(), ['blue', 'green']);
      assert.equal(Object.keys(await filesOf(page, 'image')).length, 2);
    },
  },
  {
    tool: 'pdf-suite',
    name: 'LK-084 a PDF chosen while the last one is still coming back shows its own pages, without the notes of the other',
    timeout: 150000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open();
      const page = await session.openTool('pdf-suite');
      await picker(page, '[data-open]').setInputFiles(join(folder, 'sample-form.pdf'));
      await says(page, /^Loaded/);
      await annotate(page, 'OLD NOTE', 0.3);
      await page.waitForSelector('.anno-text');
      await settled(page, 'pdf');
      for (const time of [0, 100, 300]) {
        await page.reload();
        await page.waitForSelector('#tool-widget [data-open]', { state: 'attached' });
        await wait(time);
        await picker(page, '[data-open]').setInputFiles(join(folder, 'sample.pdf'));
        await says(page, /^Loaded sample\.pdf/);
        await wait(1500);
        assert.equal(await pageCount(page), 3, `${time} ms`);
        assert.deepEqual(await annotations(page), []);
        await openProject(page, 'sample-form.pdf');
        await says(page, /^Restored/);
        assert.deepEqual([await pageCount(page), await annotations(page)], [1, ['OLD NOTE']]);
        await settled(page, 'pdf');
      }
    },
  },
  {
    tool: 'pdf-suite',
    name: 'LK-084 a title typed while a PDF is opening, before the last one is back, leaves that one within reach',
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open();
      const page = await session.openTool('pdf-suite');
      await picker(page, '[data-open]').setInputFiles(join(folder, 'sample.pdf'));
      await says(page, /^Loaded/);
      await settled(page, 'pdf');
      await goTo(page, 'browse');
      await settled(page, 'pdf');
      await page.evaluate(() => {
        const read = Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer = async function () { await new Promise((resolve) => setTimeout(resolve, 1500)); return read.call(this); };
      });
      await goTo(page, 'tool/pdf-suite');
      await page.waitForSelector('#tool-widget [data-open]', { state: 'attached' });
      await picker(page, '[data-open]').setInputFiles(join(folder, 'sample-form.pdf'));
      await wait(300);
      await setField(page, '[data-meta-title]', 'My title');
      await says(page, /^sample-form\.pdf was not opened, because you changed the document/);
      await openProject(page, 'sample.pdf');
      await says(page, /^Restored/);
      assert.equal(await pageCount(page), 3);
    },
  },
  {
    tool: 'pdf-suite',
    name: 'LK-084 a file that cannot be opened leaves the last project in place',
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open();
      const page = await session.openTool('pdf-suite');
      await picker(page, '[data-open]').setInputFiles(join(folder, 'sample.pdf'));
      await says(page, /^Loaded/);
      await settled(page, 'pdf');
      await page.reload();
      await page.waitForSelector('#tool-widget [data-open]', { state: 'attached' });
      await picker(page, '[data-open]').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nothing') });
      await says(page, /^broken\.pdf was not opened, because it is damaged or not a PDF file\.$/);
      assert.equal(await pageCount(page), 3);
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await pageCount(page), 3);
    },
  },
  {
    tool: 'pdf-suite',
    name: 'LK-284 pen strokes on eight pages, drawn without a pause, are all there after a reload',
    timeout: 90000,
    async run({ open }) {
      const session = await open({ init: slowFiles(400) });
      const page = await session.openTool('pdf-suite');
      await click(page, '[data-create-open]');
      await setField(page, '[data-create-pages]', '8');
      await click(page, '[data-create-go]');
      await says(page, /^Created/);
      // The left edge of the ink on every page, in percent of the width.
      // The cards are made again after every stroke, so a click can come too early.
      const show = (index) => page.waitForFunction((number) => {
        if (document.querySelector('[data-page-info]').textContent.startsWith(`Page ${number} of 8`)) return true;
        document.querySelector(`[data-page-grid] [data-page="${number - 1}"]`)?.click();
        return false;
      }, index + 1, { polling: 300 });
      const inks = async () => {
        const list = [];
        for (let index = 0; index < 8; index++) {
          await show(index);
          list.push(await page.locator('[data-scribble]').evaluate((canvas) => {
            const { data, width } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
            let left = width;
            for (let i = 3; i < data.length; i += 4) if (data[i]) left = Math.min(left, ((i - 3) / 4) % width);
            return Math.round((left / width) * 100);
          }));
        }
        return list;
      };
      await click(page, '[data-pdf-tool="draw"]');
      for (let index = 0; index < 8; index++) {
        await show(index);
        const box = await page.locator('[data-inner]').boundingBox();
        const x = box.x + box.width * (0.1 + index * 0.1);
        await page.mouse.move(x, box.y + 60);
        await page.mouse.down();
        await page.mouse.move(x + 10, box.y + 120, { steps: 3 });
        await page.mouse.up();
      }
      await wait(3500);
      await page.reload();
      await says(page, /^Restored/);
      const found = await inks();
      found.forEach((left, index) => assert.ok(Math.abs(left - (index + 1) * 10) <= 2, `ink of the pages starts at ${found.join()}`));
    },
  },
  {
    tool: 'data-suite',
    name: 'LK-059 a table of 60,000 rows and an edit in it come back after a reload, and not an older sheet',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('data-suite');
      await picker(page, '[data-open]').setInputFiles({ name: 'small.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nsmall\n') });
      await settled(page, 'data');
      const rows = Array.from({ length: 60000 }, (_, index) => `${index},row ${index},${'n'.repeat(70)}`);
      await picker(page, '[data-open]').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name,note\n' + rows.join('\n')) });
      await says(page, /60000 rows/);
      const cell = '[data-cell-r="1"][data-cell-c="1"]';
      await setField(page, cell, 'EDITED');
      await settled(page, 'data');
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await page.locator(cell).first().inputValue(), 'EDITED');
      await page.click('[data-sheet-tab="0"]');
      assert.equal(await page.locator('[data-cell-r="0"]').first().inputValue(), 'small');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-287 pan, equalizer and fades of a track are saved like every other edit',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('audio-suite');
      await picker(page, '[data-add-tracks]').setInputFiles(wavFile('one.wav', 2));
      await says(page, /^Added/);
      await settled(page, 'audio');
      const read = async () => (await Promise.all(['[data-pan]', '[data-eq="low"]', '[data-fade-in]', '[data-fade-out]'].map((selector) => page.locator(selector).first().inputValue()))).join();
      assert.equal(await read(), '0,0,0,0');
      await setField(page, '[data-pan]', '40');
      await setField(page, '[data-eq="low"]', '6');
      await setField(page, '[data-fade-in]', '0.5');
      await setField(page, '[data-fade-out]', '1');
      await wait(3000);
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await read(), '40,6,0.5,1');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-023 LK-024 a project that was only just begun in a tab that closes appears in the other open tab',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'first.png', '#00a000'));
      await settled(page, 'image');
      const second = await session.context.newPage();
      await second.goto(session.origin + '/#/tool/image-editor');
      await says(second, /open in another tab/);
      await picker(second, '[data-open]').setInputFiles(await picture(page, 'second.png', '#0000c0', 1600, 1200));
      await says(second, /^Loaded/);
      await second.close({ runBeforeUnload: true });
      await page.waitForSelector('.earlier-projects:not([hidden])');
      assert.deepEqual(await projects(page), ['Open second, 1600 × 1200']);
      await openProject(page, 'second');
      await says(page, /^Restored/);
      assert.match(await pixel(page, 30, 20), /^\d{1,2},\d{1,2},1\d\d/);
      assert.deepEqual(await projects(page), ['Open first, 60 × 40']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-284 a slow save that began earlier does not bring removed tracks back',
    async run({ open }) {
      // Only the first file is slow, like a long track before short ones.
      const session = await open({ init: () => {
        const make = FileSystemFileHandle.prototype.createWritable;
        let first = true;
        FileSystemFileHandle.prototype.createWritable = async function (...values) {
          if (first) { first = false; await new Promise((resolve) => setTimeout(resolve, 4000)); }
          return make.apply(this, values);
        };
      } });
      const page = await session.openTool('audio-suite');
      await picker(page, '[data-add-tracks]').setInputFiles([3, 2, 1].map((length) => wavFile(length + '.wav', length)));
      await says(page, /^Added 3/);
      await wait(1500);
      await click(page, '[data-track-del]');
      await click(page, '[data-track-del]');
      await wait(5000);
      await settled(page, 'audio');
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await trackNames(page), ['1']);
    },
  },
  ...[
    ['audio-suite', 'audio', (page) => picker(page, '[data-add-tracks]').setInputFiles(wavFile('one.wav', 1)), (page) => click(page, '[data-track-del]'), trackNames],
    ['video-suite', 'video', (page, folder) => picker(page, '[data-add-clips]').setInputFiles(join(folder, 'video.mp4')), (page) => click(page, '[data-clip-del]'), clipNames],
    ['video-suite', 'video', (page, folder) => picker(page, '[data-add-clips]').setInputFiles(join(folder, 'video.mp4')), (page) => click(page, '[data-clear-clips]'), clipNames],
    ['gif-editor', 'gif', async (page) => picker(page, '[data-gif-file]').setInputFiles(await gifFile(page, 'one.gif', 1)), (page) => click(page, '.frame-card [data-delete]'), frameDelays],
  ].map(([tool, studio, begin, empty, shown], index) => ({
    tool,
    name: `LK-285 LK-439 ${tool} stays empty after its last item was ${index === 2 ? 'cleared' : 'deleted'}, and its files are gone`,
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool(tool);
      await begin(page, await fixtures());
      await page.waitForFunction(() => document.querySelector('[data-track-name], .clip-card, .frame-card'));
      await settled(page, studio);
      await empty(page);
      await settled(page, studio);
      await page.reload();
      await page.waitForSelector('#tool-widget :not([data-studio-wait]) > [role=status]', { state: 'attached' });
      await wait(2500);
      assert.doesNotMatch(await statusOf(page), /Restored/);
      assert.deepEqual([await shown(page), await projects(page)], [[], []]);
      assert.deepEqual(await filesOf(page, studio), {});
    },
  })),
  ...['audio-suite', 'video-suite'].map((tool) => ({
    tool,
    name: `LK-439 a new project in ${tool} is still empty after a reload, and the one before can be opened or deleted with its files`,
    async run({ open, fixtures }) {
      const audio = tool === 'audio-suite', studio = audio ? 'audio' : 'video', shown = audio ? trackNames : clipNames;
      const session = await open();
      const page = await session.openTool(tool);
      await picker(page, audio ? '[data-add-tracks]' : '[data-add-clips]').setInputFiles(audio ? wavFile('one.wav', 1) : join(await fixtures(), 'video.mp4'));
      await says(page, /^Added/);
      const names = await shown(page);
      await settled(page, studio);
      await setField(page, '[data-create-name]', 'Second');
      await click(page, '[data-create-go]');
      await says(page, /^Created project/);
      await settled(page, studio);
      await page.reload();
      await page.waitForSelector('.earlier-projects:not([hidden])');
      assert.deepEqual(await shown(page), []);
      assert.equal((await projects(page)).length, 1);
      await click(page, '.earlier-projects .text-button');
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), names);
      await click(page, '[data-create-go]');
      await says(page, /^Created project/);
      await page.waitForSelector('.earlier-projects:not([hidden])');
      await settled(page, studio);
      await click(page, '.earlier-projects .icon-button');
      await page.waitForSelector('.earlier-projects', { state: 'hidden' });
      assert.deepEqual(await filesOf(page, studio), {});
      assert.ok(session.log.some((line) => /dialog confirm: Delete the earlier project/.test(line)));
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-286 a picture opened just before a profile switch stays in its own profile, with its file',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await page.evaluate(() => localStorage.setItem('localkit:profiles', '["main","kid"]'));
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'of-main.png', '#00a000'));
      await says(page, /^Loaded/);
      await goTo(page, 'settings');
      await Promise.all([page.waitForEvent('load'), page.selectOption('[data-profile-select]', 'kid')]);
      const own = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('autosave-')));
      assert.deepEqual(own, ['localkit:autosave-image']);
      assert.equal(Object.keys(await filesOf(page, 'image')).length, 1);
      await session.openTool('image-editor');
      await wait(1000);
      assert.deepEqual(await layerNames(page), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-347 a change of gain writes no sound file again',
    async run({ open }) {
      const session = await open({ init: slowFiles(0) });
      const page = await session.openTool('audio-suite');
      const sound = wavFile('long.wav', 20);
      await picker(page, '[data-add-tracks]').setInputFiles(sound);
      await says(page, /^Added/);
      await settled(page, 'audio');
      const files = await filesOf(page, 'audio');
      assert.deepEqual(Object.values(files), [sound.buffer.length], 'the file as it was opened');
      await page.evaluate(() => { window.writes = 0; });
      await setField(page, '[data-gain]', '-6');
      await settled(page, 'audio');
      assert.match(await descriptions(page, 'audio'), /"gainDb":-6/);
      assert.equal(await page.evaluate(() => window.writes), 0);
      assert.deepEqual(await filesOf(page, 'audio'), files);
    },
  },
  {
    tool: 'video-suite',
    name: 'LK-347 a reload while clips are being reordered keeps every name with its own video',
    timeout: 90000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), session = await open({ init: slowFiles(400) });
      const page = await session.openTool('video-suite');
      const sizes = Object.fromEntries(await Promise.all(['video.mp4', 'video-sub.mp4'].map(async (name) => [name, (await readFile(join(folder, name))).length])));
      // Where a browser would show other colors, the preview plays a copy that names them, which is a few bytes longer.
      const plays = (size, name) => Math.abs(size - sizes[name]) < 100;
      assert.ok(!plays(sizes['video.mp4'], 'video-sub.mp4'), 'The two files can be told apart');
      await picker(page, '[data-add-clips]').setInputFiles(Object.keys(sizes).map((name) => join(folder, name)));
      await says(page, /^Added 2/);
      await settled(page, 'video');
      let expected = ['video.mp4', 'video-sub.mp4'];
      for (const time of [0, 1300, 1700, 2100]) {
        await click(page, '.clip-card', 0);
        await click(page, '[data-clip-right]');
        expected = expected.reverse();
        await wait(time);
        await page.reload();
        await says(page, /^Restored/);
        assert.deepEqual((await clipNames(page)).map((name) => name.slice(3)), expected, `${time} ms`);
        for (const [index, name] of expected.entries()) {
          await click(page, '.clip-card', index);
          const size = await page.evaluate(async () => (await (await fetch(document.querySelector('[data-preview]').src)).blob()).size);
          assert.ok(plays(size, name), `${time} ms: ${name} has ${sizes[name]} bytes, and the preview plays ${size}`);
        }
      }
    },
  },
  ...['audio-suite', 'video-suite'].map((tool) => ({
    tool,
    name: `LK-358 a file added in ${tool} while the last session is still loading stays, after the ones from before`,
    async run({ open, fixtures }) {
      const audio = tool === 'audio-suite', studio = audio ? 'audio' : 'video', input = audio ? '[data-add-tracks]' : '[data-add-clips]';
      const shown = async (page) => (audio ? trackNames(page) : (await clipNames(page)).map((name) => name.slice(3, -4)));
      const media = async (name) => (audio ? wavFile(name + '.wav', 1) : { name: name + '.mp4', mimeType: 'video/mp4', buffer: await readFile(join(await fixtures(), 'video.mp4')) });
      const session = await open();
      const page = await session.openTool(tool);
      await picker(page, input).setInputFiles([await media('one'), await media('two')]);
      await says(page, /^Added 2/);
      await settled(page, studio);
      await goTo(page, 'browse');
      await holdReads(page);
      await goTo(page, 'tool/' + tool);
      await page.waitForSelector(`#tool-widget ${input}`, { state: 'attached' });
      await picker(page, input).setInputFiles(await media('new'));
      await says(page, /^Added/);
      assert.deepEqual(await shown(page), ['new']);
      await page.evaluate(() => window.goOn());
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), ['one', 'two', 'new']);
      await settled(page, studio);
      await page.locator('body').press('Control+z');
      await wait(300);
      assert.deepEqual(await shown(page), ['one', 'two']);
      await page.locator('body').press('Control+Shift+z');
      await settled(page, studio);
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await shown(page), ['one', 'two', 'new']);
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-707 files of deleted layers are deleted, and Storage inventory lists the ones that are left',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('image-editor');
      await picker(page, '[data-open]').setInputFiles(await picture(page, 'base.png', '#00a000'));
      await says(page, /^Loaded/);
      for (const color of ['#c00000', '#0000c0', '#c0c000']) {
        const count = (await layerNames(page)).length;
        await picker(page, '[data-add-image-file]').setInputFiles(await picture(page, color.slice(1) + '.png', color));
        await page.waitForFunction((number) => document.querySelectorAll('[data-layer-name]').length > number, count);
      }
      await settled(page, 'image');
      assert.equal(Object.keys(await filesOf(page, 'image')).length, 4);
      for (let i = 0; i < 3; i++) await click(page, '[data-layer-foot="del"]');
      assert.equal((await layerNames(page)).length, 1);
      await settled(page, 'image');
      assert.equal(Object.keys(await filesOf(page, 'image')).length, 1);
      await goTo(page, 'settings');
      await click(page, '[data-action=storage-info]');
      await page.waitForSelector('.storage-row');
      assert.match(await page.locator('.storage-row', { hasText: 'autosave-image' }).textContent(), /and 1 file,/);
    },
  },
  // In 1.1.0 every save wrote all media files again. A project that had been restored then still pointed to the replaced
  // files, and its export failed with 'The requested file could not be read'.
  ...[
    { tool: 'video-suite', add: '[data-add-clips]', files: ['video.mp4', 'film.mp4'], item: '[data-clip]', select: '[data-clip="0"]', field: '[data-trim-end]', values: [1.5, 1], save: '[data-export]' },
    { tool: 'audio-suite', add: '[data-add-tracks]', files: ['sound.wav', 'tone.wav'], item: '[data-track-row]', select: '[data-track-row="1"]', field: '[data-offset]', values: [1, 2], save: (studio) => studio.menu('File', 'exp:wav') },
    { tool: 'gif-editor', add: '[data-gif-file]', files: ['animation.gif'], item: '[data-delay]', count: 2, field: '[data-delay="1"]', values: [500, 900], save: '[data-export]' },
  ].map(({ tool, add, files, item, count = files.length, select, field, values, save }) => ({
    tool,
    name: `a restored project in ${tool} can still be exported after changes that were saved`,
    async run({ open, fixtures }) {
      const folder = await fixtures(), studio = await openStudio({ open }, tool);
      const ready = () => studio.page.waitForFunction(([selector, count]) => document.querySelectorAll('#tool-widget ' + selector).length === count, [item, count]);
      const size = async () => (await studio.exported(() => (typeof save === 'string' ? studio.click(save) : save(studio)))).bytes.length;
      await studio.choose(add, files.map((name) => join(folder, name)));
      await ready();
      await studio.reload();
      await ready();
      for (const value of values) {
        if (select) await studio.click(select);
        await studio.fill(field, value);
        await studio.saved();
        assert.ok(await size() > 200);
      }
      await studio.reload();
      await ready();
      if (select) await studio.click(select);
      assert.equal(Number(await studio.value(field)), values.at(-1));
      assert.ok(await size() > 200);
    },
  })),
];
// For leftovers-storage.mjs
export { EDITS, LEAVE, descriptions, looks, editor, filesOf, gifFile, layerNames, picker, picture, pixel, projects, says, setField, settled, slowFiles, statusOf, trackNames, wait, wavFile };
