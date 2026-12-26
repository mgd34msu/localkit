import assert from 'node:assert/strict';
import { openedTool, processorTime } from '../browser.mjs';

const pause = (time) => new Promise((done) => setTimeout(done, time));
const widget = '#tool-widget';
const status = (page) => page.locator(widget + ' [role=status]').first().textContent();
const says = (page, pattern, what = 'message') => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source)
  .catch(async () => assert.fail(`${what}: ${await status(page).catch(() => 'no status')}`));
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const goTo = (page, hash) => page.evaluate((value) => { location.hash = value; }, hash);
const until = async (read, fits, what) => {
  let value;
  for (let i = 0; i < 600; i++) { value = await read(); if (fits(value)) return value; await pause(100); }
  return assert.fail(`${what}: ${JSON.stringify(value)}`);
};
async function withData(session, id, values) {
  await session.page.goto(session.origin + '/healthz');
  await session.page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
  return session.openTool(id);
}
async function secondTab(session, id) {
  const page = await session.context.newPage();
  await page.goto(`${session.origin}/#/tool/${id}`);
  await page.waitForSelector(openedTool);
  return page;
}
// Leaves the tool and comes back without loading the page again.
async function leaveAndReturn(page, id) {
  await goTo(page, '#/browse');
  await page.waitForFunction(() => !document.querySelector('#tool-widget'));
  await goTo(page, '#/tool/' + id);
  await page.waitForSelector(openedTool);
}
// While `window.full` is set, nothing can be stored.
const canBeFull = () => {
  const real = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (window.full && this === localStorage) throw new DOMException('full', 'QuotaExceededError');
    return real.call(this, key, value);
  };
};
const setFull = (page, full) => page.evaluate((value) => { window.full = value; }, full);

// ---- Whiteboard

// Pictures from storage arrive only after `release()`, as in a tab in the background.
const latePictures = () => {
  let open;
  const released = new Promise((done) => { open = done; });
  window.release = open;
  const { set, get } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'), decode = HTMLImageElement.prototype.decode;
  Object.defineProperty(HTMLImageElement.prototype, 'src', { get, set(value) { if (String(value).startsWith('data:image/png')) void released.then(() => set.call(this, value)); else set.call(this, value); } });
  HTMLImageElement.prototype.decode = function () { return released.then(() => decode.call(this)); };
};
async function line(page, height) {
  const { x, y, width, height: high } = await page.locator(widget + ' canvas').boundingBox();
  await page.mouse.move(x + 0.1 * width, y + height * high);
  await page.mouse.down();
  await page.mouse.move(x + 0.6 * width, y + height * high, { steps: 4 });
  await page.mouse.up();
}
// The heights of the lines on the board and in storage, in tenths.
const linesOf = (page, source) => page.evaluate(async (from) => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: 900, height: 500 });
  const ctx = canvas.getContext('2d');
  if (from === 'board') ctx.drawImage(document.querySelector('#tool-widget canvas'), 0, 0);
  else {
    const blob = await (await fetch(JSON.parse(localStorage.getItem('localkit:widget:whiteboard')) || 'data:,')).blob().catch(() => null);
    if (blob?.type !== 'image/png') return '';
    ctx.drawImage(await createImageBitmap(blob), 0, 0);
  }
  const { data } = ctx.getImageData(300, 0, 1, 500), rows = new Set();
  for (let y = 0; y < 500; y++) if (data[y * 4] > 100) rows.add(Math.round(y / 50));
  return [...rows].join();
}, source);

// ---- Drafts

const fields = { snippets: ['[data-name]', '[data-body]'], 'kanban-board': ['[data-card]'], 'habit-tracker': ['[data-name]'], 'budget-tracker': ['[data-label]', '[data-amount]'], 'subscriptions-tracker': ['[data-name]', '[data-cost]'], 'countdown-board': ['[data-name]'] };
const addButton = (tool) => widget + (['kanban-board', 'countdown-board'].includes(tool) ? ' [data-start]' : ' [data-add]');
const typeInto = async (page, tool, texts) => { for (const [i, text] of texts.entries()) { await page.fill(`${widget} ${fields[tool][i]}`, text); } };
const typedIn = (page, tool) => Promise.all(fields[tool].map((field) => page.inputValue(`${widget} ${field}`)));

const openVault = async (page, action = 'unlock') => {
  await page.fill('[data-pass]', 'correct horse');
  await page.click(`[data-${action}]`);
  await page.waitForSelector('[data-title]');
};

// A track with a held A minor chord and a click every half second
function track(seconds, rate = 22050) {
  const size = seconds * rate, bytes = Buffer.alloc(44 + size * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + size * 2, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(size * 2, 40);
  const second = Float64Array.from({ length: rate }, (_, i) => [220, 262, 330].reduce((sum, tone) => sum + 0.1 * Math.sin(2 * Math.PI * tone * i / rate), i % (rate / 2) < 200 ? 0.5 * Math.sin(i / 3) : 0));
  for (let i = 0; i < size; i++) bytes.writeInt16LE(Math.round(second[i % rate] * 32000), 44 + i * 2);
  return { name: 'track.wav', mimeType: 'audio/wav', buffer: bytes };
}

export const checks = [
  {
    tool: 'whiteboard',
    name: 'a stored board that loads late is shown under the new strokes, and nothing is stored before',
    async run({ open }) {
      const session = await open({ init: latePictures });
      const page = await session.openTool('whiteboard');
      await page.evaluate(() => window.release());
      await line(page, 0.1);
      await until(() => linesOf(page, 'stored'), (rows) => rows === '1', 'the first line is not stored');
      for (const undo of [false, true]) {
        await page.reload();
        await page.waitForSelector(widget + ' canvas');
        // Longer than another tab may take to answer
        await pause(3500);
        await line(page, 0.5);
        await line(page, 0.8);
        if (undo) await page.click('[data-undo]');
        await pause(1500);
        assert.equal(await linesOf(page, 'stored'), undo ? '1,5,8' : '1', 'something was stored before the board was loaded');
        await page.evaluate(() => window.release());
        // The second time the board already holds the lines of the first time. Undo takes back the last stroke only.
        await until(() => linesOf(page, 'board'), (rows) => rows === '1,5,8', 'the board does not show all lines');
        await until(() => linesOf(page, 'stored'), (rows) => rows === '1,5,8', 'not all lines are stored');
      }
      await page.reload();
      await page.waitForSelector(widget + ' canvas');
      await page.evaluate(() => window.release());
      await until(() => linesOf(page, 'board'), (rows) => rows === '1,5,8', 'the board is not back');
      await page.click('[data-clear]');
      await until(() => linesOf(page, 'stored'), (rows) => rows === '', 'Clear is not stored');
      await page.click('[data-undo]');
      await until(() => linesOf(page, 'stored'), (rows) => rows === '1,5,8', 'Undo does not bring the board back');
    },
  },
  {
    tool: 'whiteboard',
    name: 'a drawing that cannot be stored is named, is back after another page, and the message goes away',
    async run({ open }) {
      const session = await open({ init: canBeFull, plainHttp: true });
      const page = await session.openTool('whiteboard');
      await setFull(page, true);
      await line(page, 0.3);
      await says(page, /^The board was not saved\. Browser storage is full\./);
      await leaveAndReturn(page, 'whiteboard');
      await until(() => linesOf(page, 'board'), (rows) => rows === '3', 'the drawing is lost');
      await setFull(page, false);
      await line(page, 0.6);
      await until(() => linesOf(page, 'stored'), (rows) => rows === '3,6', 'the drawing is not stored when there is room again');
      await says(page, /^Draw with mouse/);
    },
  },
  {
    tool: 'whiteboard',
    name: 'a drawing that could not be stored is not lost when another tab has the board open',
    async run({ open }) {
      const session = await open({ init: canBeFull, plainHttp: true });
      const page = await session.openTool('whiteboard');
      await line(page, 0.2);
      await until(() => linesOf(page, 'stored'), (rows) => rows === '2', 'the first line is not stored');
      await setFull(page, true);
      await line(page, 0.5);
      await says(page, /^The board was not saved\./);
      await goTo(page, '#/browse');
      await page.waitForFunction(() => !document.querySelector('#tool-widget'));
      const other = await secondTab(session, 'whiteboard');
      await until(() => linesOf(other, 'board'), (rows) => rows === '2', 'the other tab does not show the stored board');
      await line(other, 0.8);
      await until(() => linesOf(other, 'stored'), (rows) => rows === '2,8', 'the line of the other tab is not stored');
      await setFull(page, false);
      await goTo(page, '#/tool/whiteboard');
      await page.waitForSelector(widget + ' canvas');
      await until(() => linesOf(page, 'board'), (rows) => rows === '2,5,8', 'the first tab does not show the lines of both');
      await until(() => linesOf(other, 'board'), (rows) => rows === '2,5,8', 'the other tab does not show the lines of both');
      await until(() => linesOf(page, 'stored'), (rows) => rows === '2,5,8', 'the lines of both are not stored');
    },
  },
  {
    tool: 'serial-console',
    name: 'a new line takes the same time however long the log is, and old lines are left out at some point',
    alone: true,
    async run({ open }) {
      const session = await open({ init: () => {
        const port = {
          async open() { port.readable = new ReadableStream({ start: (controller) => { window.push = (text) => controller.enqueue(new TextEncoder().encode(text)); } }); port.writable = new WritableStream(); },
          async close() {},
        };
        Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port }, configurable: true });
      } });
      const page = await session.openTool('serial-console');
      await page.click('[data-connect]');
      await page.waitForFunction(() => /\[connected\]/.test(document.querySelector('.serial-log').textContent));
      const row = 'temperature 21.5 humidity 40 ok';
      const has = (text) => page.waitForFunction((wanted) => document.querySelector('.serial-log').textContent.includes(wanted), text);
      // 60 lines one by one
      const cost = (name) => processorTime(page, () => page.evaluate(async ([text, label]) => {
        const log = document.querySelector('.serial-log');
        for (let i = 0; i < 60; i++) {
          window.push(`${text} ${label}${i}\n`);
          while (!log.lastChild?.textContent.includes(`${label}${i}\n`)) await new Promise((done) => setTimeout(done, 5));
        }
      }, [row, name]));
      await cost('warm');
      const short = await cost('short');
      await page.evaluate((text) => window.push(Array.from({ length: 12000 }, (_, i) => `${text} long${i}\n`).join('')), row);
      await has('long11999\n');
      const long = await cost('later');
      assert.ok(long < short * 4 + 100, `60 lines took ${short.toFixed()} ms in a short log and ${long.toFixed()} ms in a long one`);
      const text = await page.locator('.serial-log').textContent();
      assert.ok(text.includes(Array.from({ length: 12000 }, (_, i) => `${row} long${i}\n`).join('')), 'text is missing or changed');
      const height = () => page.locator('.serial-log').evaluate((log) => log.scrollHeight - log.scrollTop - log.clientHeight);
      assert.ok(await height() < 8, 'the log does not follow the new lines');
      // Whoever reads further up stays there.
      await page.locator('.serial-log').evaluate((log) => { log.scrollTop = 100; });
      await page.evaluate(() => window.push('one more\n'));
      await has('one more');
      assert.equal(await page.locator('.serial-log').evaluate((log) => log.scrollTop), 100);
      await page.evaluate((line) => window.push(Array.from({ length: 40000 }, (_, i) => `${line} last${i}\n`).join('')), row);
      await has('last39999\n');
      const rest = await page.locator('.serial-log').textContent();
      assert.match(rest, /^The oldest lines were left out\./);
      assert.ok(rest.length >= 1e6 && rest.length < 1.1e6, String(rest.length));
      // The limit holds for text without a line end too, which arrives in long pieces when the tab is in the background.
      await page.evaluate(async () => { for (let i = 0; i < 40; i++) { window.push('😀'.repeat(25000)); await new Promise((done) => setTimeout(done, 5)); } window.push('end'); });
      await has('end');
      const endless = await page.locator('.serial-log').textContent();
      assert.ok(endless.length >= 1e6 && endless.length < 1.2e6, String(endless.length));
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('.serial-log div:not([data-left-out])')].every((block) => block.textContent.isWellFormed())), true, 'a character is cut in two');
    },
  },
  {
    tool: 'serial-console',
    name: 'sent text is above the answer of the device, on a line of its own',
    async run({ open }) {
      const session = await open({ init: () => {
        const port = {
          async open() {
            const answers = new TransformStream({ transform: (bytes, controller) => controller.enqueue(new TextEncoder().encode('got ' + new TextDecoder().decode(bytes))) });
            Object.assign(port, { readable: answers.readable, writable: answers.writable });
          },
          async close() {},
        };
        Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port }, configurable: true });
      } });
      const page = await session.openTool('serial-console');
      await page.click('[data-connect]');
      await page.waitForFunction(() => /\[connected\]/.test(document.querySelector('.serial-log').textContent));
      for (const text of ['one', 'two']) {
        await page.fill('[data-send]', text);
        await page.press('[data-send]', 'Enter');
        await page.waitForFunction((sent) => document.querySelector('.serial-log').textContent.includes('got ' + sent), text);
      }
      await pause(200);
      assert.equal(await page.locator('.serial-log').textContent(), '\n[connected]\n\n> one\ngot one\r\n\n> two\ngot two\r\n');
    },
  },
  {
    tool: 'interval-timer',
    name: 'a half-typed number does not end a session, and a new length keeps the round',
    async run({ open }) {
      const session = await open();
      await session.page.clock.install({ time: new Date('2026-03-10T12:00:00Z') });
      const page = await session.openTool('interval-timer');
      await page.clock.pauseAt(new Date('2026-03-10T12:05:00Z'));
      const shown = async () => `${await page.locator(widget + ' .clock-face').textContent()} | ${await status(page)}`;
      for (const [name, value] of [['work', '20'], ['rest', '10'], ['rounds', '5']]) await page.fill(`[data-${name}]`, value);
      await page.click('[data-start]');
      await page.clock.runFor(35100);
      assert.equal(await shown(), 'Work 15s | Round 2 of 5');
      await page.locator('[data-rounds]').click({ clickCount: 3 });
      await page.keyboard.type('1');
      await page.clock.runFor(500);
      assert.equal(await shown(), 'Work 15s | Round 2 of 5', 'with 1 of 10 typed');
      await page.keyboard.type('0');
      await page.keyboard.press('Tab');
      await page.clock.runFor(500);
      assert.equal(await shown(), 'Work 14s | Round 2 of 10');
      // The second round goes on: 6 of 40 seconds are over.
      await page.locator('[data-work]').click({ clickCount: 3 });
      await page.keyboard.type('40');
      await page.keyboard.press('Tab');
      assert.equal(await shown(), 'Work 34s | Round 2 of 10');
      // The same after a pause, in the rest.
      await page.clock.runFor(36000);
      assert.equal(await shown(), 'Rest 8s | Round 2 of 10');
      await page.click('[data-pause]');
      await page.fill('[data-work]', '100');
      await page.click('[data-start]');
      assert.equal(await shown(), 'Rest 8s | Round 2 of 10');
    },
  },
  {
    tool: 'metronome',
    name: 'typing a new number does not stop a running timer, and the metronome goes on with the new tempo',
    async run({ open }) {
      const session = await open();
      await session.page.clock.install({ time: new Date('2026-03-10T12:00:00Z') });
      let page = await session.openTool('metronome');
      await page.clock.pauseAt(new Date('2026-03-10T12:05:00Z'));
      const face = () => page.locator(widget + ' .clock-face').textContent();
      await page.click('[data-start]');
      await page.locator(widget + ' input').click({ clickCount: 3 });
      await page.keyboard.type('2');
      await page.clock.runFor(1200);
      assert.equal(await face(), '100 BPM');
      await page.keyboard.type('40');
      await page.keyboard.press('Tab');
      assert.equal(await face(), '240 BPM');
      page = await session.openTool('countdown-timer');
      await page.clock.pauseAt(new Date('2026-03-10T12:15:00Z'));
      await page.click('[data-start]');
      await page.clock.runFor(60000);
      await page.locator(widget + ' input').click({ clickCount: 3 });
      await page.keyboard.type('1');
      await page.clock.runFor(1000);
      assert.equal(await face(), '00:03:59');
      await page.keyboard.type('0');
      await page.keyboard.press('Tab');
      assert.deepEqual([await face(), await status(page)], ['00:10:00', 'The time was changed. Press Start.']);
      await page.click('[data-start]');
      await page.clock.runFor(10 * 60000 + 200);
      assert.equal(await status(page), 'Time’s up.');
      await page.fill(widget + ' input', '3');
      assert.deepEqual([await face(), await status(page)], ['00:03:00', '']);
    },
  },
  {
    tool: 'calendar-planner',
    name: 'a message about something that was not stored goes away with the next change that is',
    async run({ open }) {
      const session = await open({ init: canBeFull });
      let page = await session.openTool('calendar-planner');
      await setFull(page, true);
      await page.fill('[data-note]', 'dentist');
      await says(page, /^The note was not saved\. Browser storage is full\./);
      await setFull(page, false);
      await page.fill('[data-note]', 'dentist at 9');
      await says(page, /^\d{4}-\d\d-\d\d — has a note\.$/, 'the message stays');
      assert.deepEqual(Object.values(await stored(page, 'widget:calendar-notes')), ['dentist at 9']);
      const lists = {
        snippets: [{ snippets: [{ name: 'a', body: 'x' }, { name: 'b', body: 'y' }] }, '[data-del]', ''],
        'budget-tracker': [{ budget: [1, 2].map((id) => ({ id, label: 'x' + id, amount: 3, kind: 'out', date: '2026-01-01' })) }, '[data-del]', ''],
        'kanban-board': [{ kanban: { todo: ['a', 'b'], doing: [], done: [] } }, '.kanban-card button', 'Drag cards between columns. Stored only in this browser.'],
        'clipboard-manager': [{ 'clipboard-history': [{ text: 'a' }, { text: 'b' }] }, '[data-del]', 'The newest 20 captures are stored, only in this browser. Images over 200 KB are skipped.'],
        'countdown-board': [{ countdowns: ['a', 'b'].map((name) => ({ name, at: '2030-01-01T00:00:00.000Z' })) }, '[data-list] button', ''],
      };
      for (const [tool, [data, button, text]] of Object.entries(lists)) {
        page = await withData(session, tool, data);
        await setFull(page, true);
        await page.locator(`${widget} ${button}`).first().click();
        assert.match(await status(page).then(async (first) => first || page.locator(widget + ' [role=status]').last().textContent()), /^The .* was not (deleted|removed)\. Browser storage is full\.$/, tool);
        await setFull(page, false);
        await page.locator(`${widget} ${button}`).first().click();
        assert.equal(await page.locator(widget + ' [role=status]').last().textContent(), text, tool);
      }
    },
  },
  {
    tool: 'snippets',
    name: 'a draft that another tab has added is done with here too, and other text stays',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      for (const [tool, texts] of Object.entries({ snippets: ['greeting', 'hello'], 'kanban-board': ['greeting'], 'habit-tracker': ['greeting'], 'budget-tracker': ['greeting', '12'], 'subscriptions-tracker': ['greeting', '5'], 'countdown-board': ['greeting'] })) {
        const one = await session.openTool(tool), key = 'draft:' + tool, empty = await typedIn(one, tool);
        await typeInto(one, tool, texts);
        await until(() => stored(one, key), (draft) => texts.every((text) => Object.values(draft || {}).includes(text)), tool + ' does not store the draft');
        const two = await secondTab(session, tool);
        assert.deepEqual(await typedIn(two, tool), texts, tool);
        // The entry is completed before it is added.
        if (tool === 'snippets') await two.fill('[data-body]', 'hello world');
        await two.click(addButton(tool));
        await until(() => typedIn(one, tool), (values) => values.join() === empty.join(), tool + ' still holds the added entry');
        await pause(700);
        assert.equal(await stored(one, key), null, tool);
        // Each tab has an entry of its own.
        await typeInto(one, tool, ['first', '1', '1'].slice(0, texts.length));
        await pause(600);
        await typeInto(two, tool, ['second', '2', '2'].slice(0, texts.length));
        await pause(600);
        await two.click(addButton(tool));
        await until(() => stored(one, key), (draft) => Object.values(draft || {}).includes('first'), tool + ' loses the text of the first tab');
        assert.equal((await typedIn(one, tool))[0], 'first');
        await two.close();
      }
    },
  },
  {
    tool: 'kanban-board',
    name: 'a draft that was erased in another tab stays erased',
    async run({ open }) {
      const session = await open();
      const one = await session.openTool('kanban-board');
      await one.fill('[data-card]', 'half typed');
      await until(() => stored(one, 'draft:kanban-board'), Boolean, 'the draft is not stored');
      const two = await secondTab(session, 'snippets');
      await two.evaluate(() => localStorage.clear());
      await pause(1200);
      assert.equal(await one.evaluate(() => localStorage.getItem('localkit:draft:kanban-board')), null);
      assert.equal(await one.inputValue('[data-card]'), 'half typed');
    },
  },
  {
    tool: 'snippets',
    name: 'text that could not be stored is back when the tool is opened again, and a reload asks first',
    async run({ open }) {
      const session = await open({ init: canBeFull, plainHttp: true });
      const cases = [
        ['snippets', '[data-body]', 'typed text', 'draft:snippets'], ['scratchpad', 'textarea', 'typed text', 'scratchpad'],
        ['flashcards', 'textarea', 'one = 1', 'widget:flashcards-text'], ['days-until', '[data-label]', 'typed text', 'widget:days-until'],
        ['calendar-planner', '[data-note]', 'typed text', 'widget:calendar-notes'],
      ];
      for (const [tool, field, text, key] of cases) {
        const page = await session.openTool(tool);
        await setFull(page, true);
        await page.locator(widget + ' ' + field).fill(text);
        await leaveAndReturn(page, tool);
        assert.equal(await page.inputValue(widget + ' ' + field), text, tool);
        // Once there is room again, the next change stores all of it.
        await setFull(page, false);
        await page.locator(widget + ' ' + field).press('End');
        await page.keyboard.type('!');
        await until(() => stored(page, key), (value) => JSON.stringify(value)?.includes(text + '!'), tool + ' is not stored when there is room again');
      }
      const page = await session.openTool('scratchpad');
      await setFull(page, true);
      await page.locator(widget + ' textarea').fill('more');
      await says(page, /Not saved\. Browser storage is full\./);
      await page.locator(widget + ' textarea').press('End');
      await page.keyboard.type('x');
      assert.match(await status(page), /Not saved/, 'the message goes away while nothing is stored');
      session.log.length = 0;
      await page.reload();
      assert.ok(session.log.some((entry) => entry.startsWith('dialog beforeunload')), 'no question before the reload');
    },
  },
  {
    tool: 'secure-notes',
    name: 'the vault stays open while a half-typed note cannot be stored, and leaving keeps the note',
    async run({ open }) {
      const session = await open({ init: canBeFull });
      const page = await session.openTool('secure-notes');
      await openVault(page, 'create');
      await setFull(page, true);
      await page.fill('[data-title]', 'Draft');
      await page.fill('[data-body]', 'secret text');
      await page.click('[data-lock]');
      await says(page, /^The vault is still open, because the half-typed note could not be stored\. Browser storage is full\./);
      assert.equal(await page.inputValue('[data-body]'), 'secret text');
      // Encrypting takes longer on a slow computer, and the passphrase can be there before it has ended.
      await page.evaluate(() => {
        const real = SubtleCrypto.prototype.encrypt;
        SubtleCrypto.prototype.encrypt = async function (...values) { await new Promise((done) => setTimeout(done, 700)); return real.apply(this, values); };
      });
      await leaveAndReturn(page, 'secure-notes');
      await openVault(page);
      assert.deepEqual([await page.inputValue('[data-title]'), await page.inputValue('[data-body]')], ['Draft', 'secret text']);
      await setFull(page, false);
      await page.click('[data-lock]');
      await page.waitForSelector('[data-unlock]');
      assert.equal(await status(page), '');
      await openVault(page);
      assert.equal(await page.inputValue('[data-body]'), 'secret text');
      // An empty form has nothing to lose.
      await page.fill('[data-title]', '');
      await page.fill('[data-body]', '');
      await setFull(page, true);
      await page.click('[data-lock]');
      await page.waitForSelector('[data-unlock]');
    },
  },
  {
    tool: 'days-until',
    name: 'the stored name is read back without a date and when it is empty',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('days-until');
      await page.fill('[data-label]', 'Exam');
      await page.reload();
      await page.waitForSelector('[data-label]');
      assert.equal(await page.inputValue('[data-label]'), 'Exam');
      await page.fill('[data-target]', '2090-01-01T10:00');
      await page.fill('[data-label]', '');
      await page.reload();
      await page.waitForSelector('[data-label]');
      assert.equal(await page.inputValue('[data-label]'), '');
      assert.match(await status(page), /^Countdown is in /);
      assert.equal(await (await withData(session, 'days-until', { 'widget:days-until': { target: '2090-01-01T10:00' } })).inputValue('[data-label]'), 'Trip');
    },
  },
  {
    tool: 'bpm-key-finder',
    name: 'the page goes on while a track is analyzed',
    async run({ open }) {
      // Counts how often the page is free between the parts that the browser does by itself. The clock of the page runs ten
      // times as fast, as on a slow computer: a fast one is done after a few turns.
      const session = await open({ init: () => {
        const clock = performance.now.bind(performance);
        performance.now = () => clock() * 10;
        const { port1, port2 } = new MessageChannel(), render = OfflineAudioContext.prototype.startRendering;
        let count = 0;
        window.parts = [];
        port1.onmessage = () => { count++; setTimeout(() => port2.postMessage(0), 1); };
        port2.postMessage(0);
        window.endPart = () => { window.parts.push(count); count = 0; };
        OfflineAudioContext.prototype.startRendering = async function () { window.endPart(); const sound = await render.call(this); count = 0; return sound; };
      } });
      const page = await session.openTool('bpm-key-finder');
      await page.evaluate(() => {
        const line = document.querySelector('#tool-widget [role=status]');
        new MutationObserver(() => { if (/Estimated/.test(line.textContent)) window.endPart(); }).observe(line, { childList: true });
      });
      await page.locator(widget + ' input[type=file]').setInputFiles(track(240));
      await says(page, /Estimated key: A minor/);
      assert.equal(await page.locator(widget + ' .clock-face').textContent(), '120 BPM');
      const [, tempo, notes] = await page.evaluate(() => window.parts);
      assert.ok(tempo >= 4 && notes >= 4, `the page was free ${tempo} times while the tempo was read and ${notes} times while the notes were read`);
    },
  },
  {
    tool: 'secure-notes',
    name: 'Enter held down on Delete deletes one entry, and a note that could not be deleted stays in the list',
    async run({ open }) {
      const session = await open({ init: canBeFull }), rows = (page) => page.locator(widget + ' .snippet-row').count();
      const focused = (page) => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.tagName);
      // One question for every entry that a key asked to delete. It is counted when the key is up again, without a wait.
      const asked = () => session.log.filter((line) => line.startsWith('dialog confirm')).length;
      const hold = async (page) => {
        for (let i = 0; i < 12; i++) { await page.keyboard.down('Enter'); await pause(60); }
        await page.keyboard.up('Enter');
      };
      const page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', 'correct horse');
      await page.click('[data-create]');
      for (const [i, name] of ['a', 'b', 'c', 'd'].entries()) {
        await page.fill('[data-title]', name);
        await page.fill('[data-body]', 'text of ' + name);
        await page.click('[data-add]');
        await until(() => rows(page), (count) => count === i + 1, 'the note is not added');
      }
      await page.locator('[data-del]').first().focus();
      await hold(page);
      assert.equal(asked(), 1, 'Secure Notes, Enter held down: not one question');
      await until(() => rows(page), (count) => count === 3, 'Secure Notes, Enter held down: not exactly one note is deleted');
      assert.equal(await focused(page), 'Delete b', 'Secure Notes: the focus after a delete');
      await setFull(page, true);
      await page.keyboard.press('Enter');
      await says(page, /^The note was not deleted\. Browser storage is full\./);
      assert.equal(asked(), 2, 'Secure Notes, storage full: not one question');
      assert.deepEqual(await page.locator(widget + ' .snippet-row strong').allTextContents(), ['b', 'c', 'd'], 'Secure Notes, storage full');
      await setFull(page, false);
      const snippets = await withData(session, 'snippets', { snippets: ['a', 'b', 'c'].map((name) => ({ name, body: 'x' })) });
      await snippets.locator('[data-del]').first().focus();
      await hold(snippets);
      assert.equal(asked(), 3, 'Snippets, Enter held down: not one question');
      assert.equal(await rows(snippets), 2, 'Snippets, Enter held down: not exactly one is deleted');
      // The last button of a column can be one that is switched off.
      const board = await withData(session, 'kanban-board', { kanban: { done: ['one', 'two'] } });
      await board.locator('[data-column-id=done] [data-delete]').last().focus();
      await board.keyboard.press('Enter');
      await until(() => focused(board), (name) => name === 'Delete card one', 'Kanban: the focus is not on the other card');
      assert.equal(asked(), 4, 'Kanban: not one question');
    },
  },
  {
    tool: 'secure-notes',
    name: 'notes that take long to be read do not replace newer ones',
    async run({ open }) {
      const session = await open({ init: () => {
        const real = SubtleCrypto.prototype.decrypt;
        SubtleCrypto.prototype.decrypt = async function (...values) {
          const late = window.late, bytes = await real.apply(this, values);
          if (late) await new Promise((done) => { window.release = done; });
          return bytes;
        };
      } });
      const names = (page) => page.locator(widget + ' .snippet-row strong').allTextContents();
      const enter = async (page, action) => { await page.fill('[data-pass]', 'correct horse'); await page.click(`[data-${action}]`); await page.waitForSelector('[data-title]'); };
      const add = async (page, name) => { await page.fill('[data-title]', name); await page.fill('[data-body]', 'x'); await page.click('[data-add]'); };
      const one = await session.openTool('secure-notes');
      await enter(one, 'create');
      const two = await secondTab(session, 'secure-notes');
      await two.waitForSelector('[data-unlock]');
      await enter(two, 'unlock');
      // The first tab is still reading the note of the second one when it stores its own.
      await one.evaluate(() => { window.late = true; });
      await add(two, 'theirs');
      await one.waitForFunction(() => window.release);
      await one.evaluate(() => { window.late = false; });
      await add(one, 'mine');
      await until(() => names(one), (rows) => rows.join() === 'theirs,mine', 'the own note is not shown');
      await one.evaluate(() => window.release());
      await pause(500);
      assert.deepEqual(await names(one), ['theirs', 'mine']);
      await until(() => names(two), (rows) => rows.join() === 'theirs,mine', 'the other tab does not show both notes');
    },
  },
  {
    tool: 'flashcards',
    name: 'the message about a deck that was not saved stays, and a known card is known again when its term is back',
    async run({ open }) {
      const session = await open({ init: canBeFull });
      const page = await session.openTool('flashcards');
      const area = page.locator(widget + ' textarea'), deck = await area.inputValue();
      await page.click('[data-known]');
      assert.match(await status(page), /· 1 known/);
      await area.fill(deck.replace('France', 'Franc'));
      await page.keyboard.press('Tab');
      assert.match(await status(page), /· 0 known/);
      await area.fill(deck);
      await page.keyboard.press('Tab');
      assert.match(await status(page), /· 1 known/);
      await setFull(page, true);
      await area.fill('one = 1\ntwo = 2');
      await page.keyboard.press('Tab');
      assert.match(await status(page), /^The deck was not saved\. Browser storage is full\. 1 \/ 2 · 0 known/);
      await setFull(page, false);
      await area.fill('one = 1\ntwo = 2\nthree = 3');
      await page.keyboard.press('Tab');
      assert.match(await status(page), /^1 \/ 3 · 0 known/);
      // Marks are not lost either.
      await setFull(page, true);
      await page.click('[data-known]');
      assert.match(await status(page), /^What you know was not saved\. Browser storage is full\. 2 \/ 3 · 1 known/);
      await setFull(page, false);
      await page.click('[data-known]');
      assert.match(await status(page), /^3 \/ 3 · 2 known/);
      assert.deepEqual(await stored(page, 'widget:flashcards-known'), ['France', 'one', 'two']);
      // A mark that could not be stored is still there after another page, and is stored then.
      await page.click('[data-unknown]');
      await setFull(page, true);
      await page.click('[data-unknown]');
      assert.match(await status(page), /^What you know was not saved\. Browser storage is full\. 2 \/ 3 · 1 known/);
      await goTo(page, '#/browse');
      await page.waitForFunction(() => !document.querySelector('#tool-widget'));
      await setFull(page, false);
      await goTo(page, '#/tool/flashcards');
      await says(page, /^1 \/ 3 · 1 known/);
      assert.deepEqual(await stored(page, 'widget:flashcards-known'), ['France', 'two']);
    },
  },
  {
    tool: 'camera-filters',
    name: 'a camera that has gone is no longer called on',
    async run({ open }) {
      const session = await open({ init: () => {
        if (!navigator.mediaDevices) return;
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (wanted) => window.stream = await real(wanted);
        // Firefox gives the listeners of a track only events of its own, none made by a script. So they are called here.
        const { addEventListener } = EventTarget.prototype, waiting = [];
        MediaStreamTrack.prototype.addEventListener = function (type, act, ...rest) { if (type === 'ended') waiting.push([this, act]); return addEventListener.call(this, type, act, ...rest); };
        window.unplug = () => { for (const track of window.stream.getTracks()) { track.stop(); for (const [one, act] of waiting) if (one === track) act.call(track, new Event('ended')); } };
      } });
      let page = await session.openTool('webcam-photo');
      await page.click('[data-start]');
      await says(page, /^Camera ready\.$/);
      await page.evaluate(() => window.unplug());
      assert.equal(await status(page), 'The camera has stopped.');
      assert.equal(await page.isDisabled('[data-stop]'), true);
      page = await session.openTool('camera-filters');
      await says(page, /^The camera is on\.$/);
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
      await page.evaluate(() => window.unplug());
      assert.match(await status(page), /^The camera has stopped\./);
      await page.click('[data-capture]');
      assert.match(await status(page), /^The camera has stopped\./);
      assert.equal(await page.locator(widget + ' a[download]').count(), 0);
    },
  },
  {
    tool: 'gif-editor',
    name: 'the small picture of a narrow, tall frame has a limited height, and half a number does not end the animation',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('gif-editor');
      await page.waitForSelector('[data-add-frames]', { state: 'attached' });
      const picture = (width, height) => page.evaluate(([wide, high]) => { const canvas = document.createElement('canvas'); Object.assign(canvas, { width: wide, height: high }); canvas.getContext('2d').fillRect(0, 0, wide, high); return canvas.toDataURL().split(',')[1]; }, [width, height]);
      const add = async (sizes) => page.locator('[data-add-frames]').setInputFiles(await Promise.all(sizes.map(async ([width, height], i) => ({ name: `${i}.png`, mimeType: 'image/png', buffer: Buffer.from(await picture(width, height), 'base64') }))));
      const thumbs = () => page.locator('.frame-card canvas').evaluateAll((nodes) => nodes.map((node) => { const { width, height } = node.getBoundingClientRect(); return [node.width, node.height, Math.round(width), Math.round(height)].join(' '); }));
      await add([[20, 4000], [20, 4000]]);
      await until(async () => (await thumbs()).length, (count) => count === 2, 'the frames are not added');
      assert.deepEqual(await thumbs(), Array(2).fill('1 216 96 218'));
      // While 10 is typed over 5, the animation passes 1.
      await page.locator('[data-loop-count]').click({ clickCount: 3 });
      await page.keyboard.type('1');
      await pause(1500);
      assert.equal(await page.locator('[data-playpause]').textContent(), 'Pause');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play');
    },
  },
  {
    tool: 'gif-editor',
    name: 'resizing gives the page a turn, and does not undo what is changed meanwhile',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('gif-editor');
      await page.waitForSelector('[data-add-frames]', { state: 'attached' });
      const picture = await page.evaluate(() => { const canvas = document.createElement('canvas'); Object.assign(canvas, { width: 64, height: 48 }); canvas.getContext('2d').fillRect(0, 0, 64, 48); return canvas.toDataURL().split(',')[1]; });
      await page.locator('[data-add-frames]').setInputFiles([1, 2, 3].map((i) => ({ name: `${i}.png`, mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') })));
      await says(page, /^3 frames · 64×48/);
      await page.fill('[data-width]', '32');
      await page.evaluate(() => { document.querySelector('[data-apply-width]').click(); document.querySelector('[data-delete="0"]').click(); });
      await says(page, /^The frames were changed while they were being resized\./);
      assert.equal(await page.locator('.frame-card').count(), 2);
      await page.click('[data-apply-width]');
      await says(page, /^2 frames · 32×24/);
    },
  },
  {
    tool: 'typing-test',
    name: 'a key changes only its own letter in the passage',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('typing-test');
      await page.fill(widget + ' textarea', 'word and another '.repeat(50));
      await page.fill('[data-type]', 'wor');
      const count = await page.evaluate(async () => {
        const seen = [], watch = new MutationObserver((list) => { seen.push(...list); }), input = document.querySelector('[data-type]');
        watch.observe(document.querySelector('.typing-passage'), { childList: true, subtree: true, attributes: true });
        input.value += 'x';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((done) => setTimeout(done));
        return seen.reduce((sum, { type, addedNodes }) => sum + (type === 'attributes' ? 1 : addedNodes.length), 0);
      });
      assert.equal(count, 1);
      assert.deepEqual(await page.locator('.typing-passage span').evaluateAll((nodes) => nodes.slice(0, 5).map((node) => node.textContent + node.className)), ['wcorrect', 'ocorrect', 'rcorrect', 'dincorrect', ' pending']);
    },
  },
  {
    tool: 'flashcards',
    name: 'a tab separates the sides of a card, so that formulas stay whole',
    async run({ open }) {
      const session = await open(), page = await session.openTool('flashcards');
      const cards = async (deck) => {
        await page.fill(widget + ' textarea', deck);
        await page.keyboard.press('Tab');
        const out = [];
        for (let i = 0; i < deck.trim().split('\n').length; i++) {
          const front = await page.textContent('.flashcard');
          await page.click('.flashcard');
          out.push([front, await page.textContent('.flashcard')]);
          await page.click('[data-unknown]');
        }
        return out;
      };
      assert.deepEqual(await cards('E=mc^2\tmass and energy\nx = 2\ttwo\n'), [['E=mc^2', 'mass and energy'], ['x = 2', 'two']]);
      assert.deepEqual(await cards('France = Paris\nJapan = Tokyo\t(since 1868)\na=b\tc'), [['France', 'Paris'], ['Japan', 'Tokyo\t(since 1868)'], ['a=b', 'c']]);
    },
  },
  {
    tool: 'webcam-recorder',
    name: 'while a recording runs the line says so, also when the last one is finished then',
    async run({ open }) {
      const session = await open({ init: () => {
        const { arrayBuffer } = Blob.prototype;
        Blob.prototype.arrayBuffer = async function () { if (window.slow) await new Promise((done) => { window.release = done; }); return arrayBuffer.call(this); };
      } });
      const page = await session.openTool('webcam-recorder');
      await page.click('[data-start]');
      await says(page, /^Recording…$/);
      await page.waitForFunction(() => document.querySelector('#tool-widget video').currentTime > 0.5);
      await page.evaluate(() => { window.slow = true; });
      await page.click('[data-stop]');
      await says(page, /^Finishing the recording…$/);
      await page.click('[data-start]');
      await says(page, /^Recording…$/);
      await page.evaluate(() => { window.slow = false; window.release(); });
      await page.waitForSelector(widget + ' a[download]');
      await pause(500);
      assert.equal(await status(page), 'Recording…');
      await page.click('[data-stop]');
      await says(page, /^Ready to download\./);
    },
  },
  {
    tool: 'minesweeper',
    name: 'the keys do what the help says',
    async run({ open }) {
      const session = await open(), page = await session.openTool('minesweeper');
      assert.match(await page.locator(widget + ' .widget-panel > p').last().textContent(), /Enter or Space does what a click does, and F flags/);
      const cell = (index) => page.locator(`${widget} [data-index="${index}"]`), label = async (index) => (await cell(index).getAttribute('aria-label')).split(', ').at(-1);
      await cell(0).focus();
      await page.keyboard.press('f');
      assert.equal(await label(0), 'flagged');
      await page.click('[data-flags]');
      await cell(1).focus();
      await page.keyboard.press('Enter');
      assert.equal(await label(1), 'flagged');
      await page.click('[data-flags]');
      await cell(40).focus();
      await page.keyboard.press('Enter');
      assert.doesNotMatch(await label(40), /flagged|hidden/);
    },
  },
  {
    tool: 'minesweeper',
    name: 'every game has all its mines, also with many flags before the first cell',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('minesweeper');
      for (const flags of [70, 76, 80]) {
        await page.click('[data-new]');
        const end = await page.evaluate((count) => {
          const cell = (i) => document.querySelector(`#tool-widget [data-index="${i}"]`);
          const flag = (i) => cell(i).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          for (let i = 0; i < count; i++) flag(i);
          cell(80).click();
          for (let i = 0; i < count; i++) flag(i);
          // A lost game shows all mines. When every other cell is open, the game is won, and the hidden cells are the mines.
          const text = () => document.querySelector('#tool-widget [role=status]').textContent, cells = () => [...document.querySelectorAll('#tool-widget .mine-cell')];
          for (let i = 0; i < 81 && !/^(Boom|Cleared)/.test(text()); i++) if (!cell(i).classList.contains('open')) cell(i).click();
          const won = /^Cleared/.test(text());
          return { mines: cells().filter((node) => (won ? !node.classList.contains('open') : node.textContent === '✸')).length, first: cell(80).textContent, text: text() };
        }, flags);
        assert.match(end.text, /^(Boom|Cleared)/, `${flags} flags`);
        assert.equal(end.mines, 10, `${flags} flags`);
        assert.notEqual(end.first, '✸');
      }
    },
  },
  {
    tool: 'noise-mixer',
    name: 'a slider moves only the sound that is playing',
    async run({ open }) {
      const session = await open({ init: () => {
        window.gains = [];
        const make = AudioContext.prototype.createGain;
        AudioContext.prototype.createGain = function () { const node = make.call(this); window.gains.push(node.gain); return node; };
        window.listeners = 0;
        const add = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (type, ...rest) { if (type === 'input' && this.dataset?.channel) window.listeners++; return add.call(this, type, ...rest); };
      } });
      const page = await session.openTool('noise-mixer');
      for (let i = 0; i < 5; i++) await page.click('[data-toggle]');
      assert.equal(await page.evaluate(() => window.listeners), 4);
      await page.locator('[data-channel="pink"]').fill('50');
      const gains = await page.evaluate(() => window.gains.map((gain) => Math.round(gain.value * 100) / 100));
      assert.equal(gains.length, 12);
      assert.deepEqual(gains.slice(0, 8), [0, 0.16, 0, 0, 0, 0.16, 0, 0]);
      assert.deepEqual(gains.slice(8), [0, 0.2, 0, 0]);
    },
  },
  {
    tool: 'noise-mixer',
    name: 'pink noise is made by the published filter',
    async run({ open }) {
      const session = await open({ init: () => {
        window.buffers = [];
        const { start } = AudioBufferSourceNode.prototype;
        AudioBufferSourceNode.prototype.start = function (...rest) { window.buffers.push(this.buffer); return start.apply(this, rest); };
        // One sample of 1 in silence: what comes out is the answer of the filter. Each sound takes 2.1 seconds of samples.
        const { sampleRate } = new AudioContext(), one = sampleRate * 2 + Math.round(sampleRate / 10) + 20000;
        let count = 0;
        Math.random = () => (count++ === one ? 1 : 0.5);
      } });
      const page = await session.openTool('noise-mixer');
      await page.click('[data-toggle]');
      const got = await page.evaluate(() => { const data = window.buffers[1].getChannelData(0), at = data.findIndex((value) => Math.abs(value) > 1e-6); return [...data.slice(at, at + 12)]; });
      // The filter with six poles by Paul Kellet
      const poles = [[0.99886, 0.0555179], [0.99332, 0.0750759], [0.969, 0.153852], [0.8665, 0.3104856], [0.55, 0.5329522], [-0.7616, -0.016898]];
      const want = got.map((_, n) => 0.11 * (poles.reduce((sum, [pole, share]) => sum + share * pole ** n, 0) + (n === 0 ? 0.5362 : 0) + (n === 1 ? 0.115926 : 0)));
      got.forEach((value, n) => assert.ok(Math.abs(value - want[n]) < 1e-6, `sample ${n}: ${value} instead of ${want[n]}`));
    },
  },
  {
    tool: 'ear-trainer',
    name: 'a wrong answer names the interval in good English',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('ear-trainer');
      for (const [chance, text] of [[0.999, 'That was an Octave.'], [0.6, 'That was a Perfect 5th.']]) {
        await page.evaluate((value) => { Math.random = () => value; }, chance);
        await page.click('[data-play]');
        await page.click('[data-answer="Minor 2nd"]');
        assert.ok((await status(page)).startsWith(text), await status(page));
      }
    },
  },
];
