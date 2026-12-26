import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import bwip from 'bwip-js';
import { openedTool } from '../browser.mjs';
import { engine } from '../other-browsers.mjs';

const run = promisify(execFile);
const pause = (time) => new Promise((done) => setTimeout(done, time));
const widget = '#tool-widget';
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const store = (page, values) => page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
const goTo = (page, hash) => page.evaluate((value) => { location.hash = value; }, hash);
const says = (page, pattern, what = 'message', timeout = 60000) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source, { timeout })
  .catch(async () => assert.fail(`${what}: ${await page.locator(widget + ' [role=status]').first().textContent().catch(() => 'no status')}`));
const toast = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#notice')?.textContent), pattern.source).catch(() => assert.fail('no message like ' + pattern));
// Opens a tool with data that is already stored.
async function withData(session, id, values) {
  await session.page.goto(session.origin + '/healthz');
  await store(session.page, values);
  return session.openTool(id);
}
// A second tab of the same browser with the same tool.
async function secondTab(session, id) {
  const page = await session.context.newPage();
  page.setDefaultTimeout(15000);
  page.on('dialog', (dialog) => dialog.accept().catch(() => {}));
  await page.goto(`${session.origin}/#/tool/${id}`);
  await page.waitForSelector(openedTool);
  return page;
}
const kept = (page) => page.evaluate(async () => {
  const rows = JSON.parse(localStorage.getItem('localkit:your-files') || '[]'), files = [];
  const folder = await navigator.storage?.getDirectory?.().catch(() => null);
  for (const row of rows) files.push({ name: row.name, tool: row.tool, size: folder ? (await (await folder.getFileHandle(encodeURIComponent(row.blobId))).getFile()).size : row.size });
  return files;
});

// ---- Recorders and cameras

const recorder = (tool, start = '[data-start]') => ({
  tool,
  name: `LK-136 leaving ${tool} while it records keeps the recording in Your Files`,
  async run({ open }) {
    const session = await open({ init: () => { if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = async () => { const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d'); setInterval(() => { ctx.fillStyle = '#' + Math.random().toString(16).slice(2, 8); ctx.fillRect(0, 0, 300, 150); }, 50); return canvas.captureStream(); }; } });
    const page = await session.openTool(tool);
    await page.click(start);
    await page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled);
    await pause(engine === 'firefox' ? 4000 : 1500); // Firefox can take a second or two until the first sound comes.
    await goTo(page, '#/browse');
    await toast(page, /was saved in Your Files/);
    const files = await kept(page);
    assert.equal(files.length, 1);
    assert.equal(files[0].tool, tool);
    assert.match(files[0].name, /-recording-.*\.(?:webm|ogg)$/); // Firefox records sound as Ogg.
    assert.ok(files[0].size > 1000, String(files[0].size));
  },
});
// The browser's answer about the camera comes only when `allow()` is called in the page.
const slowPermission = () => {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.streams = [];
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    window.asked = true;
    await new Promise((done) => { window.allow = done; });
    const stream = await real(wanted);
    window.streams.push(stream);
    return stream;
  };
};
const leavesEarly = (tool, press) => ({
  tool,
  name: `LK-491 ${tool} does not turn on the camera or microphone after the user has left`,
  async run({ open }) {
    const session = await open({ init: slowPermission });
    const page = await session.openTool(tool);
    await press?.(page);
    await page.waitForFunction(() => window.asked).catch(() => assert.fail('no request for the camera or microphone'));
    await goTo(page, '#/browse');
    await page.waitForFunction(() => !document.querySelector('#tool-widget'));
    await page.evaluate(() => window.allow());
    await page.waitForFunction(() => window.streams.length).catch(() => assert.fail('the browser gives no stream'));
    await pause(300);
    assert.deepEqual(await page.evaluate(() => window.streams.flatMap((stream) => stream.getTracks().map((track) => track.readyState))), ['ended']);
  },
});

// ---- Two tabs

const addNote = async (page, title, body) => {
  await page.fill('[data-title]', title);
  await page.fill('[data-body]', body);
  await page.click('[data-add]');
  await page.waitForFunction((text) => [...document.querySelectorAll('#tool-widget .snippet-row')].some((row) => row.textContent.includes(text)), body);
};
const openVault = async (page, action = 'unlock') => {
  await page.fill('[data-pass]', 'correct horse');
  await page.click(`[data-${action}]`);
  await page.waitForSelector('[data-title]');
};
const rowTexts = (page) => page.locator(widget + ' [data-list] .snippet-row p').allTextContents();
const LISTS = {
  'kanban-board': { key: 'kanban', add: async (page, text) => { await page.fill('[data-card]', text); await page.click('[data-start]'); }, read: (value) => value.todo.slice(1), row: '.kanban-card' },
  'countdown-board': { key: 'countdowns', add: async (page, text) => { await page.fill('[data-name]', text); await page.click('[data-start]'); }, read: (value) => value.map((item) => item.name), row: '[data-list] > *' },
  'subscriptions-tracker': { key: 'widget:subscriptions', add: async (page, text) => { await page.fill('[data-name]', text); await page.fill('[data-cost]', '5'); await page.click('[data-add]'); }, read: (value) => value.map((item) => item.name), row: '.subs-list li' },
  'habit-tracker': { key: 'habits', add: async (page, text) => { await page.fill('[data-name]', text); await page.click('[data-add]'); }, read: (value) => value.list.map((item) => item.name), row: '.snippet-row' },
  'budget-tracker': { key: 'budget', add: async (page, text) => { await page.fill('[data-label]', text); await page.fill('[data-amount]', '2'); await page.click('[data-add]'); }, read: (value) => value.map((item) => item.label), row: '.snippet-row' },
  snippets: { key: 'snippets', add: async (page, text) => { await page.fill('[data-name]', text); await page.fill('[data-body]', 'text'); await page.click('[data-add]'); }, read: (value) => value.map((item) => item.name), row: '.snippet-row' },
};
const pressAdd = { 'kanban-board': '[data-start]', 'countdown-board': '[data-start]' };

// ---- Whiteboard

const box = async (page) => page.locator(widget + ' canvas').boundingBox();
async function line(page, from, to) {
  const { x, y, width, height } = await box(page);
  await page.mouse.move(x + from[0] * width, y + from[1] * height);
  await page.mouse.down();
  await page.mouse.move(x + to[0] * width, y + to[1] * height, { steps: 5 });
  await page.mouse.up();
}
const drawn = (page) => page.evaluate(() => {
  const canvas = document.querySelector('#tool-widget canvas');
  if (!canvas) return -1;
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] !== 0x1a || data[i + 1] !== 0x1d || data[i + 2] !== 0x1c) count++;
  return count;
});
const until = async (read, fits, what) => {
  let value;
  for (let i = 0; i < 600; i++) { value = await read(); if (fits(value)) return value; await pause(100); }
  return assert.fail(`${what}: ${JSON.stringify(value)}`);
};

const daysBack = (count, from = new Date()) => Array.from({ length: count }, (_, i) => { const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() - i, 12); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`; });
const streak = (page) => page.locator(widget + ' .snippet-row small').first().textContent();

export const checks = [
  recorder('voice-recorder'),
  recorder('webcam-recorder'),
  recorder('screen-recorder'),
  {
    tool: 'voice-recorder',
    name: 'LK-136 a recording is downloaded on leaving when Your Files keeps nothing, and a reload asks first',
    async run({ open }) {
      const session = await open();
      const page = await withData(session, 'voice-recorder', { preferences: { keepResults: false } });
      await page.click('[data-start]');
      await says(page, /Recording/, 'the recording does not start', 15000);
      await pause(800);
      await page.click('[data-stop]');
      await says(page, /not kept in Your Files/);
      const question = page.waitForEvent('dialog');
      await page.reload();
      assert.equal((await question).type(), 'beforeunload');
      await page.waitForSelector('[data-start]');
      await page.click('[data-start]');
      await says(page, /Recording/, 'the recording does not start', 15000);
      await pause(800);
      const download = page.waitForEvent('download');
      await goTo(page, '#/browse');
      assert.match((await download).suggestedFilename(), /^audio-recording-.*\.(?:webm|ogg)$/);
      assert.deepEqual(await kept(page), []);
    },
  },
  {
    tool: 'camera-filters',
    name: 'LK-136 photos and finished recordings that were neither kept nor downloaded are downloaded on leaving',
    async run({ open }) {
      const session = await open();
      for (const [tool, press, ending] of [['camera-filters', '[data-capture]', 'png'], ['webcam-photo', '[data-start]', 'png']]) {
        const page = await withData(session, tool, { preferences: { keepResults: false } });
        if (tool === 'camera-filters') await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
        await page.click(press);
        if (tool !== 'camera-filters') { await page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled); await pause(500); await page.click('[data-stop]'); }
        await says(page, /not kept in Your Files/, tool, 15000);
        const download = page.waitForEvent('download').catch(() => assert.fail(tool + ' loses the photo'));
        await goTo(page, '#/browse');
        assert.match((await download).suggestedFilename(), new RegExp(`^camera-photo.*\\.${ending}$`));
      }
      const page = await withData(session, 'camera-filters', { preferences: { keepResults: true } });
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
      await page.click('[data-capture]');
      await until(() => kept(page), (files) => files.length === 1 && /^camera-photo-[\dT-]+\.png$/.test(files[0].name), 'the photo is not in Your Files once');
    },
  },
  {
    tool: 'webcam-recorder',
    name: 'LK-487 a recorder that makes MP4 gives an .mp4 file with its type',
    async run({ open }) {
      const session = await open({ init: () => {
        // Like Safari: MP4 without being asked, and no type before the recording has started.
        const Real = window.MediaRecorder;
        window.MediaRecorder = class extends Real {
          constructor(stream) { super(stream, { mimeType: 'video/mp4' }); }
          get mimeType() { return this.state === 'inactive' && !this.begun ? '' : super.mimeType; }
          start(time) { super.start(time); this.begun = true; }
        };
      } });
      const page = await session.openTool('webcam-recorder');
      await page.click('[data-start]');
      await page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled);
      await pause(1200);
      await page.click('[data-stop]');
      const link = page.locator(widget + ' a[download]');
      await link.waitFor();
      const file = await link.evaluate(async (node) => { const blob = await (await fetch(node.href)).blob(); return { name: node.download, type: blob.type, start: await blob.slice(4, 8).text() }; });
      assert.equal(file.start, 'ftyp');
      assert.match(file.name, /\.mp4$/);
      assert.match(file.type, /^video\/mp4/);
    },
  },
  leavesEarly('camera-filters'),
  leavesEarly('barcode-scanner', async (page) => {
    await page.evaluate(() => { window.BarcodeDetector ||= class { async detect() { return []; } }; });
    await page.click('[data-start]');
  }),
  leavesEarly('audio-suite', (page) => page.locator('[data-record]').evaluate((node) => node.click())),
  {
    tool: 'camera-filters',
    name: 'LK-965 Camera Filters says over plain HTTP that it needs localhost or HTTPS',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await session.openTool('camera-filters');
      await says(page, /This needs localhost or HTTPS\./);
    },
  },
  {
    tool: 'barcode-scanner',
    name: 'LK-259 still images of bar codes and QR codes are read without a detector of the browser, also over plain HTTP',
    async run({ open }) {
      const folder = await mkdtemp(join(tmpdir(), 'localkit-codes-'));
      try {
        const codes = [['ean13', '5901234123457', 'ean_13'], ['upce', '01234565', 'upc_e'], ['code128', 'LocalKit-128', 'code_128'], ['qrcode', 'https://example.test/', 'qr_code']];
        for (const [bcid, text] of codes) {
          await writeFile(join(folder, bcid + '.svg'), bwip.toSVG({ bcid, text, scale: 3, ...(bcid === 'qrcode' ? {} : { height: 15, includetext: true }), backgroundcolor: 'ffffff', padding: 10 }));
          await run('rsvg-convert', [join(folder, bcid + '.svg'), '-o', join(folder, bcid + '.png')]);
          await run('magick', [join(folder, bcid + '.png'), '-rotate', '4', '-quality', '80', join(folder, bcid + '.jpg')]);
        }
        const session = await open({ plainHttp: true });
        const page = await session.openTool('barcode-scanner');
        for (const [bcid, text, format] of codes) {
          await page.setInputFiles(widget + ' [data-file]', join(folder, bcid + '.jpg'));
          await says(page, /^Found 1 code\.$/, bcid);
          assert.equal(await page.locator('[data-results] li code').first().textContent(), text);
          assert.equal(await page.locator('[data-results] li small').first().textContent(), format);
        }
        await run('magick', ['-size', '300x200', 'xc:white', join(folder, 'empty.png')]);
        await page.setInputFiles(widget + ' [data-file]', join(folder, 'empty.png'));
        await says(page, /^No code found/, 'an empty picture', 30000);
      } finally { await rm(folder, { recursive: true, force: true }); }
    },
  },
  {
    tool: 'barcode-scanner',
    name: 'LK-259 the camera reads a bar code without a detector of the browser',
    async run({ open }) {
      const svg = bwip.toSVG({ bcid: 'ean13', text: '5901234123457', scale: 3, height: 15, backgroundcolor: 'ffffff', padding: 10 });
      const session = await open({ init: `delete window.BarcodeDetector; window.codePicture = ${JSON.stringify('data:image/svg+xml,' + encodeURIComponent(svg))};
        if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
          const image = new Image(); image.src = window.codePicture; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
          const ctx = canvas.getContext('2d');
          setInterval(() => { ctx.fillStyle = '#888'; ctx.fillRect(0, 0, 640, 480); ctx.drawImage(image, 120, 120, 400, 220); }, 50);
          return window.stream = canvas.captureStream();
        };` });
      const page = await session.openTool('barcode-scanner');
      await page.click('[data-start]');
      await page.waitForFunction(() => document.querySelector('[data-results] code')?.textContent === '5901234123457').catch(() => assert.fail('the camera finds no code'));
      await page.click('[data-stop]');
      assert.equal(await page.evaluate(() => window.stream.getTracks()[0].readyState), 'ended');
    },
  },
  // ---- Two tabs
  ...Object.entries(LISTS).map(([tool, { key, add, read, row }]) => ({
    tool,
    name: `LK-137 two tabs of ${tool} keep each other's entries`,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const one = await session.openTool(tool), two = await secondTab(session, tool);
      await add(one, 'from one');
      await two.waitForFunction(([selector]) => [...document.querySelectorAll('#tool-widget ' + selector)].some((node) => node.textContent.includes('from one')), [row]).catch(() => {});
      await add(two, 'from two');
      // What one tab stores reaches the other one a moment later.
      const names = async () => read(await stored(one, key));
      await until(names, (list) => isDeepStrictEqual(list, ['from one', 'from two']), 'the stored list');
      for (const page of [one, two]) await page.waitForFunction(([selector]) => ['from one', 'from two'].every((text) => [...document.querySelectorAll('#tool-widget ' + selector)].some((node) => node.textContent.includes(text))), [row]).catch(() => assert.fail('a tab does not show both entries'));
      // Both at once.
      await one.evaluate(() => { window.press = (selector) => new Promise((done) => setTimeout(() => { document.querySelector('#tool-widget ' + selector).click(); done(); }, 700 - Date.now() % 500)); });
      await two.evaluate(() => { window.press = (selector) => new Promise((done) => setTimeout(() => { document.querySelector('#tool-widget ' + selector).click(); done(); }, 700 - Date.now() % 500)); });
      const name = { 'kanban-board': '[data-card]', 'budget-tracker': '[data-label]' }[tool] || '[data-name]';
      for (const [page, text] of [[one, 'third'], [two, 'fourth']]) {
        await page.fill(name, text);
        for (const [selector, value] of [['[data-amount]', '1'], ['[data-cost]', '1'], ['[data-body]', 'text']]) if (await page.locator(widget + ' ' + selector).count()) await page.fill(selector, value);
      }
      await Promise.all([one, two].map((page) => page.evaluate((selector) => window.press(selector), pressAdd[tool] || '[data-add]')));
      await pause(1200);
      await until(names, (list) => isDeepStrictEqual(list.sort(), ['fourth', 'from one', 'from two', 'third']), 'the stored list');
    },
  })),
  {
    tool: 'calendar-planner',
    name: 'LK-137 two tabs of Calendar Planner keep each other\'s notes',
    async run({ open }) {
      const session = await open();
      const one = await session.openTool('calendar-planner'), two = await secondTab(session, 'calendar-planner');
      const holds = (wanted) => until(async () => Object.values(await stored(one, 'widget:calendar-notes') ?? {}), (texts) => isDeepStrictEqual(texts.sort(), wanted), 'the stored notes');
      for (const [page, day, text, marked] of [[one, 3, 'note one', 1], [two, 4, 'note two', 2]]) {
        await page.locator('.cal-day').nth(day).click();
        await page.fill('[data-note]', text);
        await page.locator('[data-note]').blur();
        await until(() => Promise.all([one, two].map((tab) => tab.locator('.cal-day.has-note').count())), (counts) => counts.every((count) => count === marked), 'days with a note in both tabs');
      }
      await holds(['note one', 'note two']);
      // Typed and left at once.
      await one.locator('[data-note]').fill('note one, longer');
      await goTo(one, '#/browse');
      await holds(['note one, longer', 'note two']);
    },
  },
  {
    tool: 'secure-notes',
    name: 'LK-137 two tabs of Secure Notes keep each other\'s notes, and an erased vault is noticed',
    async run({ open }) {
      const session = await open();
      const one = await session.openTool('secure-notes');
      await openVault(one, 'create');
      const two = await secondTab(session, 'secure-notes');
      await openVault(two);
      await addNote(one, 'A', 'from tab A');
      await addNote(two, 'B', 'from tab B');
      await until(() => rowTexts(one), (rows) => rows.length === 2, 'the first tab does not show both notes');
      // Both at once.
      for (const [page, text] of [[one, 'C'], [two, 'D']]) { await page.fill('[data-title]', text); await page.fill('[data-body]', 'body ' + text); }
      await Promise.all([one.click('[data-add]'), two.click('[data-add]')]);
      await until(async () => [...await rowTexts(one), ...await rowTexts(two)], (rows) => rows.length === 8, 'a note is missing');
      const three = await secondTab(session, 'secure-notes');
      await openVault(three);
      assert.deepEqual((await rowTexts(three)).sort(), ['body C', 'body D', 'from tab A', 'from tab B']);
      await one.click('[data-lock]');
      await one.click('[data-forget]');
      await two.waitForSelector('[data-create]').catch(() => assert.fail('the other tab still shows the notes'));
      await says(two, /erased in another tab/);
    },
  },
  {
    tool: 'secure-notes',
    name: 'LK-138 Forget vault asks first, and No keeps the notes',
    async run({ open }) {
      const session = await open({ dialogs: 'dismiss' });
      const page = await session.openTool('secure-notes');
      await openVault(page, 'create');
      await addNote(page, 'A', 'keep me');
      await page.click('[data-lock]');
      await page.waitForSelector('[data-forget]');
      await page.click('[data-forget]');
      assert.ok(session.log.some((entry) => /^dialog confirm: .*cannot be recovered/.test(entry)), 'no question');
      assert.ok(await stored(page, 'vault'), 'the vault is gone');
      await openVault(page);
      assert.deepEqual(await rowTexts(page), ['keep me']);
    },
  },
  {
    tool: 'scratchpad',
    name: 'LK-138 Scratchpad, Clipboard Manager and Habit Tracker ask before they delete everything',
    async run({ open }) {
      const session = await open({ dialogs: 'dismiss' });
      const values = { scratchpad: 'my text', 'clipboard-history': [{ text: 'copied' }], habits: { list: [{ id: 'h1', name: 'Read' }], checks: { h1: ['2026-01-01'] } } };
      for (const [tool, button, key] of [['scratchpad', '[data-clear]', 'scratchpad'], ['clipboard-manager', '[data-clear]', 'clipboard-history'], ['habit-tracker', '[data-del]', 'habits']]) {
        const page = await withData(session, tool, { [key]: values[key] });
        const before = session.log.length;
        await page.click(button);
        await pause(400);
        assert.ok(session.log.slice(before).some((entry) => /^dialog confirm: Delete .*This cannot be undone/.test(entry)), tool + ' does not ask');
        assert.deepEqual(await stored(page, key), values[key], tool);
      }
      const willing = await open();
      const page = await withData(willing, 'scratchpad', { scratchpad: 'my text' });
      await page.click('[data-clear]');
      assert.equal(await page.inputValue('textarea'), '');
      assert.equal(await stored(page, 'scratchpad'), '');
    },
  },
  {
    tool: 'snippets',
    name: 'one entry of a stored list is deleted only after a question that names it',
    async run({ open }) {
      const lists = {
        snippets: ['snippets', [{ name: 'Greeting', body: 'x' }, { name: 'b', body: 'y' }], '[data-del]', 'snippet “Greeting”'],
        'clipboard-manager': ['clipboard-history', [{ text: 'first' }, { text: 'second' }], '[data-del]', 'entry “first”'],
        'budget-tracker': ['budget', [{ id: 1, label: 'Rent', amount: 3, kind: 'out', date: '2026-01-01' }], '[data-del]', 'entry “Rent”'],
        'kanban-board': ['kanban', { todo: ['Buy milk', 'b'], doing: [], done: [] }, '.kanban-card [data-delete]', 'card “Buy milk”'],
        'subscriptions-tracker': ['widget:subscriptions', [{ name: 'Music', cost: 9, periodsPerYear: 12, label: 'month' }], '[data-remove]', 'subscription “Music”'],
        'countdown-board': ['countdowns', [{ name: 'Trip', at: '2030-01-01T00:00:00.000Z' }], '[data-list] button', 'countdown “Trip”'],
      };
      const asked = (session) => session.log.filter((line) => line.startsWith('dialog confirm'));
      const count = (value) => JSON.stringify(value).length;
      for (const dialogs of ['dismiss', 'accept']) {
        const session = await open({ dialogs });
        for (const [tool, [key, data, button, name]] of Object.entries(lists)) {
          const page = await withData(session, tool, { [key]: data }), before = await stored(page, key), questions = asked(session).length;
          await page.locator(`${widget} ${button}`).first().click();
          await until(() => asked(session).length, (now) => now === questions + 1, `${tool} does not ask`);
          assert.ok(asked(session).at(-1).includes(`Delete the ${name}? This cannot be undone.`), asked(session).at(-1));
          if (dialogs === 'accept') await until(() => stored(page, key), (now) => count(now) < count(before), `${tool} does not delete the entry`);
          else { await pause(200); assert.deepEqual(await stored(page, key), before, tool); }
        }
        const page = await session.openTool('secure-notes');
        await openVault(page, 'create');
        await addNote(page, 'Router', 'admin');
        await page.click('[data-del]');
        await until(() => asked(session).at(-1), (line) => line.includes('Delete the note “Router”? This cannot be undone.'), 'Secure Notes does not ask');
        if (dialogs === 'accept') await until(() => rowTexts(page), (rows) => !rows.length, 'the note is not deleted');
        else { await pause(400); assert.equal((await rowTexts(page)).length, 1); }
      }
    },
  },
  // ---- Whiteboard
  {
    tool: 'whiteboard',
    name: 'LK-257 a second tab shows the board, and strokes, Undo and Clear in one tab reach the other',
    async run({ open }) {
      const session = await open();
      const one = await session.openTool('whiteboard');
      await line(one, [0.1, 0.1], [0.4, 0.1]);
      await line(one, [0.1, 0.2], [0.4, 0.2]);
      const two = await secondTab(session, 'whiteboard');
      const first = await drawn(one), like = (wanted) => (count) => Math.abs(count - wanted) <= 20; // WebKit smooths the edges of lines a little differently in each tab.
      assert.ok(first > 1000);
      await until(() => drawn(two), like(first), 'the second tab does not show the board');
      await line(two, [0.6, 0.5], [0.9, 0.5]);
      const both = await drawn(two);
      assert.ok(both > first + 100);
      await until(() => drawn(one), like(both), 'the first tab has lost its strokes');
      await one.click('[data-undo]');
      await until(() => drawn(one), like(first), 'Undo');
      await until(() => drawn(two), like(first), 'Undo does not reach the other tab');
      await two.click('[data-clear]');
      await until(() => drawn(one), (count) => count === 0, 'Clear does not reach the other tab');
      await one.click('[data-undo]');
      await until(() => drawn(two), like(first), 'the cleared board does not come back');
    },
  },
  {
    tool: 'whiteboard',
    name: 'LK-257 a stroke in a tab of version 1.1.0 can be undone',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('whiteboard');
      await line(page, [0.1, 0.1], [0.4, 0.1]);
      const before = await drawn(page);
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        Object.assign(canvas, { width: 900, height: 500 });
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#1a1d1c'; ctx.fillRect(0, 0, 900, 500); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 10, 10);
        new BroadcastChannel('localkit-whiteboard').postMessage({ image: canvas.toDataURL() });
      });
      await until(() => drawn(page), (count) => count === 100, 'the other picture does not arrive');
      await page.click('[data-undo]');
      await until(() => drawn(page), (count) => count === before, 'the drawing is lost');
    },
  },
  {
    tool: 'whiteboard',
    name: 'LK-258 the drawing is back after another page, after a reload and over plain HTTP',
    async run({ open }) {
      for (const plainHttp of [false, true]) {
        const session = await open({ plainHttp });
        const page = await session.openTool('whiteboard');
        await line(page, [0.1, 0.1], [0.8, 0.8]);
        const count = await drawn(page);
        await goTo(page, '#/browse');
        await page.waitForFunction(() => !document.querySelector('#tool-widget'));
        await page.goBack();
        await until(() => drawn(page), (now) => now === count, 'empty after going back');
        await line(page, [0.1, 0.8], [0.8, 0.1]);
        const more = await drawn(page);
        await page.reload();
        await until(() => drawn(page), (now) => now === more, 'the last stroke is lost by a reload');
      }
    },
  },
  {
    tool: 'whiteboard',
    name: 'LK-947 a single click draws a dot of the chosen width',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('whiteboard');
      const { x, y } = await box(page);
      await page.mouse.click(x + 100, y + 100, { button: 'right' });
      assert.equal(await drawn(page), 0);
      await page.locator('[data-width]').fill('20');
      await page.mouse.click(x + 100, y + 100);
      const count = await drawn(page);
      assert.ok(count > 280 && count < 380, String(count)); // 314 for a circle 20 wide
      await page.click('[data-undo]');
      assert.equal(await drawn(page), 0);
      assert.equal(await page.isDisabled('[data-undo]'), true);
    },
  },
  // ---- Trackers
  {
    tool: 'habit-tracker',
    name: 'LK-260 the streak counts every day in a row, and yesterday\'s run stays until today is over',
    async run({ open }) {
      const session = await open();
      const days = daysBack(31);
      for (const [ticked, expected] of [[days.slice(0, 30), 30], [days.slice(1), 30], [days.slice(2), 0], [[days[0], days[1], days[3]], 2]]) {
        const page = await withData(session, 'habit-tracker', { habits: { list: [{ id: 'h1', name: 'Read' }], checks: { h1: ticked } } });
        assert.equal(await streak(page), 'streak ' + expected);
      }
    },
  },
  {
    tool: 'habit-tracker',
    name: 'LK-952 the days move on when the page stays open over midnight',
    async run({ open }) {
      const session = await open({ context: { timezoneId: 'Europe/Berlin' } });
      await session.page.clock.install({ time: new Date('2026-05-10T23:50:00+02:00') });
      const page = await withData(session, 'habit-tracker', { habits: { list: [{ id: 'h1', name: 'Read' }], checks: { h1: ['2026-05-10'] } } });
      const last = page.locator('.habit-days button').last();
      assert.equal(await last.getAttribute('data-day'), '2026-05-10');
      await page.clock.fastForward('08:00:00');
      assert.equal(await last.getAttribute('data-day'), '2026-05-11');
      await last.click();
      assert.deepEqual((await stored(page, 'habits')).checks.h1, ['2026-05-10', '2026-05-11']);
      assert.equal(await streak(page), 'streak 2');
    },
  },
  {
    tool: 'budget-tracker',
    name: 'LK-261 older entries can be shown and deleted',
    async run({ open }) {
      const session = await open();
      const entry = (label, amount, id) => ({ id, label, amount, kind: 'out', date: '2026-01-01' });
      const page = await withData(session, 'budget-tracker', { budget: [entry('MISTAKE', 99999, 1), ...Array.from({ length: 30 }, (_, i) => entry('row ' + i, 1, i + 2))] });
      assert.equal(await page.locator('.snippet-row').count(), 30);
      const button = page.getByRole('button', { name: 'Show 1 older entry' });
      await button.click().catch(() => assert.fail('nothing says that an entry is hidden'));
      assert.equal(await page.locator('.snippet-row').count(), 31);
      await page.locator('.snippet-row', { hasText: 'MISTAKE' }).getByRole('button', { name: 'Delete' }).click();
      assert.match(await page.locator(widget).textContent(), /Expenses 30\.00 · Balance -30\.00/);
    },
  },
  {
    tool: 'budget-tracker',
    name: 'LK-953 amounts are added in whole cents',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('budget-tracker');
      for (const [label, amount, kind] of [['a', '0.10', 'out'], ['b', '0.20', 'out'], ['c', '0.30', 'in']]) {
        await page.fill('[data-label]', label); await page.fill('[data-amount]', amount); await page.selectOption('[data-kind]', kind); await page.click('[data-add]');
      }
      assert.match(await page.locator(widget).textContent(), /Income 0\.30 · Expenses 0\.30 · Balance 0\.00/);
    },
  },
  {
    tool: 'snippets',
    name: 'LK-488 a half-typed entry stays when an old one is changed, and is back after another page',
    async run({ open }) {
      const session = await open();
      const cases = [
        ['snippets', { snippets: [{ name: 'old', body: 'x' }] }, { '[data-name]': 'half', '[data-body]': 'typed text' }, '[data-del]'],
        ['habit-tracker', { habits: { list: [{ id: 'h1', name: 'Run' }], checks: {} } }, { '[data-name]': 'half typed' }, '[data-day]'],
        ['budget-tracker', { budget: [{ id: 1, label: 'old', amount: 3, kind: 'out', date: '2026-01-01' }] }, { '[data-label]': 'half typed', '[data-amount]': '12.5' }, '[data-del]'],
        ['kanban-board', {}, { '[data-card]': 'half typed' }, '.kanban-card button'],
      ];
      for (const [tool, data, fields, change] of cases) {
        const page = await withData(session, tool, data);
        const check = async (when) => { for (const [selector, text] of Object.entries(fields)) assert.equal(await page.inputValue(widget + ' ' + selector), text, `${tool} ${selector} ${when}`); };
        for (const [selector, text] of Object.entries(fields)) await page.fill(widget + ' ' + selector, text);
        await page.locator(widget + ' ' + change).first().click();
        await check('after the change');
        await goTo(page, '#/browse');
        await page.waitForFunction(() => !document.querySelector('#tool-widget'));
        await page.goBack();
        await page.waitForSelector(widget + ' ' + Object.keys(fields)[0]);
        await check('after another page');
      }
    },
  },
  {
    tool: 'secure-notes',
    name: 'LK-488 a half-typed secure note stays when another is deleted, and is back after locking, never as plain text',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('secure-notes');
      await openVault(page, 'create');
      await addNote(page, 'old', 'old note');
      await page.fill('[data-title]', 'Draft');
      await page.fill('[data-body]', 'long unsaved text');
      await page.click('[data-del]');
      await until(() => rowTexts(page), (rows) => rows.length === 0, 'the old note is not deleted');
      assert.equal(await page.inputValue('[data-title]'), 'Draft');
      assert.equal(await page.inputValue('[data-body]'), 'long unsaved text');
      await page.click('[data-lock]');
      assert.doesNotMatch(await page.locator('#main').evaluate((node) => node.innerHTML + [...node.querySelectorAll('input, textarea')].map((field) => field.value)), /unsaved/);
      await openVault(page);
      assert.equal(await page.inputValue('[data-body]'), 'long unsaved text');
      await page.locator('[data-body]').press('End');
      await page.keyboard.type(' and more');
      const before = await stored(page, 'vault');
      await goTo(page, '#/browse');
      await until(() => stored(page, 'vault'), (vault) => vault.data !== before.data, 'the typed text is not stored on leaving');
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /unsaved/);
      await session.openTool('secure-notes');
      await openVault(page);
      assert.equal(await page.inputValue('[data-body]'), 'long unsaved text and more');
      await page.click('[data-add]');
      await until(() => rowTexts(page), (rows) => rows.join() === 'long unsaved text and more', 'the note is not added once');
      assert.equal(await page.inputValue('[data-body]'), '');
    },
  },
  {
    tool: 'scratchpad',
    name: 'LK-683 typed text is stored while typing and when the page is left or reloaded, also with two tabs',
    async run({ open }) {
      const session = await open();
      const page = await withData(session, 'scratchpad', { scratchpad: 'AAA' });
      const area = page.locator(widget + ' textarea');
      await area.evaluate((node) => { node.focus(); node.setSelectionRange(3, 3); });
      await page.keyboard.insertText(' BBB');
      await goTo(page, '#/browse');
      await page.waitForFunction(() => !document.querySelector('#tool-widget'));
      await page.goBack();
      assert.equal(await area.inputValue(), 'AAA BBB');
      await area.evaluate((node) => { node.focus(); node.setSelectionRange(7, 7); });
      await page.keyboard.insertText(' CCC');
      await page.reload();
      assert.equal(await area.inputValue(), 'AAA BBB CCC');
      // Without a pause.
      await area.evaluate((node) => { let count = 0; const timer = setInterval(() => { node.value += 'x'; node.dispatchEvent(new Event('input', { bubbles: true })); if (++count === 60) clearInterval(timer); }, 50); });
      await pause(2000);
      assert.match(await stored(page, 'scratchpad'), /x{5}/);
      await pause(1800);
      const two = await secondTab(session, 'scratchpad');
      await two.locator(widget + ' textarea').fill('replaced in the other tab');
      await until(() => area.inputValue(), (text) => text === 'replaced in the other tab', 'the first tab shows old text');
    },
  },
  // ---- Data of other programs
  {
    tool: 'habit-tracker',
    name: 'LK-844 LK-845 wrongly shaped values and markup in stored data leave the tools usable',
    async run({ open }) {
      const session = await open();
      const bad = '"><h1 class="inj">x</h1>';
      const cases = [
        ['habit-tracker', 'habits', [{ list: [] }, [], { list: 1 }, { list: [{ id: 'constructor', name: 'Odd' }, { id: '__proto__', name: 'Odder' }], checks: [] }, { list: [{ id: bad, name: bad }], checks: {} }]],
        ['snippets', 'snippets', [{}, [null, { name: bad, body: bad }]]],
        ['clipboard-manager', 'clipboard-history', [{}, [{ image: bad }, { text: bad }, { image: 'data:image/png;base64,' + bad }]]],
        ['budget-tracker', 'budget', [{}, [{ id: 1, label: 'a', amount: '5', kind: 'out' }], [{ id: bad, label: bad, amount: 5, kind: bad, date: bad }]]],
        ['countdown-board', 'countdowns', [{}, [{ name: bad, at: bad }]]],
        ['eyedropper-picker', 'widget:eyedropper', [{}, [bad, 5]]],
        ['subscriptions-tracker', 'widget:subscriptions', [{}, [{ name: bad, cost: 1, periodsPerYear: 1, label: bad }]]],
      ];
      for (const [tool, key, values] of cases) for (const value of values) {
        const page = await withData(session, tool, { [key]: value });
        const what = `${tool} with ${JSON.stringify(value)}`;
        assert.ok(await page.locator(widget + ' button').count() > 0, what + ' is empty');
        assert.equal(await page.locator('.inj').count(), 0, what + ' becomes page content');
        assert.deepEqual(session.log.filter((entry) => entry.startsWith('pageerror')), [], what);
      }
    },
  },
  // ---- Serial Console
  {
    tool: 'serial-console',
    name: 'LK-691 Disconnect and leaving the page close the serial port, and it can be opened again',
    async run({ open }) {
      const session = await open({ init: () => {
        // Behaves as the Web Serial specification says: close() cancels the stream and fails while it is locked.
        const port = {
          opened: false, readable: null, writable: null, sent: '',
          async open() {
            if (this.opened) throw new Error('The port is already open.');
            this.opened = true;
            this.readable = new ReadableStream({ start: (controller) => { this.push = (text) => controller.enqueue(new TextEncoder().encode(text)); this.fail = (error) => controller.error(error); } });
            this.writable = new WritableStream({ write: (chunk) => { this.sent += new TextDecoder().decode(chunk); } });
          },
          async close() { await this.readable?.cancel(); await this.writable?.abort(); this.readable = this.writable = null; this.opened = false; },
        };
        window.port = port;
        Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port }, configurable: true });
      } });
      const page = await session.openTool('serial-console');
      const log = page.locator('.serial-log'), button = page.locator('[data-connect]');
      const logged = (pattern) => until(() => log.textContent(), (text) => pattern.test(text), 'the log does not show ' + pattern);
      await button.click();
      await logged(/\[connected\]/);
      await page.evaluate(() => window.port.push('hello'));
      await logged(/hello/);
      await page.fill('[data-send]', 'AT');
      await page.press('[data-send]', 'Enter');
      await logged(/> AT/);
      assert.equal(await page.evaluate(() => window.port.sent), 'AT\r\n');
      await button.click();
      await logged(/\[disconnected\]/);
      assert.equal(await page.evaluate(() => window.port.opened), false, 'the port is still open');
      await button.click();
      await until(() => button.textContent(), (text) => text === 'Disconnect', 'the second connection fails');
      assert.doesNotMatch(await log.textContent(), /already open/);
      await goTo(page, '#/browse');
      await until(() => page.evaluate(() => window.port.opened), (opened) => !opened, 'the port stays open after leaving');
      // An unplugged device.
      await session.openTool('serial-console');
      await button.click();
      await until(() => button.textContent(), (text) => text === 'Disconnect', 'no connection');
      await page.evaluate(() => { const { port } = window; port.fail(new Error('The device has been lost.')); port.readable = null; });
      await logged(/The device has been lost/);
      await until(() => button.textContent(), (text) => text === 'Connect', 'the button still says Disconnect');
    },
  },
  // ---- Timers
  {
    tool: 'metronome',
    name: 'LK-843 an empty number box starts nothing',
    async run({ open }) {
      const session = await open({ init: () => { window.tones = 0; const make = AudioContext.prototype.createOscillator; AudioContext.prototype.createOscillator = function () { window.tones++; return make.call(this); }; } });
      for (const tool of ['metronome', 'timer', 'countdown-timer', 'pomodoro-timer']) {
        const page = await session.openTool(tool);
        await page.fill(widget + ' input', '');
        await page.click('[data-start]');
        await pause(500);
        assert.equal(await page.evaluate(() => window.tones), 0, tool);
        assert.equal(await page.locator(widget + ' [role=status]').textContent(), '', tool);
        assert.equal(await page.evaluate(() => document.querySelector('#tool-widget input').checkValidity()), false, tool);
      }
    },
  },
  {
    tool: 'interval-timer',
    name: 'LK-486 tones come in time while the timers of the page are slowed down as in a hidden tab',
    async run({ open }) {
      // Timers of the page run only once a minute; the sound output and its events go on.
      const session = await open({ init: () => {
        window.tones = [];
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (at) { window.tones.push([Math.max(at ?? 0, this.context.currentTime), this.frequency.value]); window.audio = this.context; return start.call(this, at); };
        const real = window.setInterval;
        window.setInterval = (action, time, ...rest) => real(action, window.slow ? 60000 : time, ...rest);
      } });
      let page = await session.openTool('interval-timer');
      await page.fill('[data-work]', '2'); await page.fill('[data-rest]', '1'); await page.fill('[data-rounds]', '2');
      await page.evaluate(() => { window.slow = true; });
      await page.click('[data-start]');
      await says(page, /All rounds complete/, 'the end is not noticed', 30000);
      // On a slow computer the sound output of Firefox starts a second or two late. That moves only the first tone.
      const tones = await page.evaluate(() => window.tones), begin = engine === 'firefox' ? tones[1][0] - 2 : tones[0][0];
      if (engine === 'firefox') tones[0][0] = Math.min(tones[0][0], begin);
      assert.deepEqual(tones.map(([, frequency]) => frequency), [880, 440, 880, 880]);
      [0, 2, 3, 5].forEach((at, i) => assert.ok(Math.abs(tones[i][0] - begin - at) < 0.25, JSON.stringify(tones)));
      page = await session.openTool('countdown-timer');
      await page.fill(widget + ' input', '0.05');
      await page.evaluate(() => { window.slow = true; });
      await page.click('[data-start]');
      await says(page, /Time’s up/, 'the end is not noticed', 30000);
      assert.equal((await page.evaluate(() => window.tones)).length, 1);
      // Pause and Reset take the planned tone back.
      await page.evaluate(() => { window.tones = []; window.stopped = 0; const stop = OscillatorNode.prototype.stop; OscillatorNode.prototype.stop = function (at) { if (at === undefined) window.stopped++; return stop.call(this, at); }; });
      await page.click('[data-reset]');
      await page.click('[data-start]');
      await page.waitForFunction(() => window.tones.length === 1);
      const stopped = await page.evaluate(() => window.stopped);
      await page.click('[data-pause]');
      assert.equal(await page.evaluate(() => window.stopped), stopped + 1);
    },
  },
];
