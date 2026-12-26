import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const widget = '#tool-widget';
const goTo = (page, hash) => page.evaluate((value) => { location.hash = value; }, hash);
const says = (page, pattern, selector = widget + ' [role=status]') => page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent), [selector, pattern.source])
  .catch(async () => assert.fail(`${selector} says "${await page.locator(selector).first().textContent().catch(() => 'nothing')}", not ${pattern}`));
// Opens a tool with data that is already stored.
async function withData(session, id, values) {
  await session.page.goto(session.origin + '/healthz');
  await session.page.evaluate((all) => { for (const [key, value] of Object.entries(all)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
  return session.openTool(id);
}
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
// Notes each tone with the time at which it sounds, on the clock of the sound output. Tones that are taken back are removed.
const noteTones = () => {
  window.tones = [];
  const { start, stop } = OscillatorNode.prototype;
  OscillatorNode.prototype.start = function (at) { this.tone = { at: Math.max(at ?? 0, this.context.currentTime), frequency: this.frequency.value }; window.tones.push(this.tone); window.audio = this.context; return start.call(this, at); };
  OscillatorNode.prototype.stop = function (at) { if (at === undefined && this.tone.at > this.context.currentTime) window.tones.splice(window.tones.indexOf(this.tone), 1); return stop.call(this, at); };
};
const tones = (page) => page.evaluate(() => window.tones.map(({ at }) => at).filter((at) => at < window.audio.currentTime).sort((a, b) => a - b));

// Canvases that cannot be written as a file, as when a picture is too large
const noPictures = () => { HTMLCanvasElement.prototype.toBlob = function (done) { setTimeout(done, 0, null); }; };
// A serial port whose device answers each line
const fakePort = () => {
  let send;
  const port = {
    async open() {
      port.readable = new ReadableStream({ start(controller) { send = (text) => controller.enqueue(new TextEncoder().encode(text)); } });
      port.writable = new WritableStream({ write(bytes) { const line = new TextDecoder().decode(bytes).trim(); setTimeout(() => send(line === 'AT' ? 'OK' : 'version:2\r\n'), 20); } });
    },
    async close() {},
  };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => port } });
};
const luminance = ([r, g, b]) => [r, g, b].map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (one, two) => { const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b); return (high + 0.05) / (low + 0.05); };
// Colors as the browser paints them, also for color-mix()
const painted = (page, selector) => page.locator(selector).first().evaluate((node) => {
  const { backgroundColor, color } = getComputedStyle(node), ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return [backgroundColor, color].map((value) => { ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]; });
});

export const checks = [
  // ---- Timers
  {
    tool: 'timer',
    name: 'a running timer goes on when another page is opened, and rings there',
    async run({ open }) {
      const session = await open({ init: noteTones }), page = await session.openTool('timer');
      await page.fill(widget + ' input', '0.08');
      await page.click('[data-start]');
      await goTo(page, '#/tool/word-counter');
      await says(page, /^Countdown Timer goes on and rings/, '#notice');
      await says(page, /^Countdown Timer: time’s up\.$/, '#notice');
      // On a busy computer the sound comes a little later than the message.
      await page.waitForFunction(() => window.tones.some(({ at }) => at < window.audio.currentTime));
      assert.equal((await tones(page)).length, 1, 'It rings once');
      await goTo(page, '#/tool/timer');
      await says(page, /^Time’s up\.$/);
      assert.equal(await page.inputValue(widget + ' input'), '0.08');
      await page.click('[data-start]');
      assert.equal(await page.textContent('.clock-face'), '00:00:05');
    },
  },
  {
    tool: 'timer',
    name: 'a timer that is started again right after its end goes on in another page',
    async run({ open }) {
      const session = await open({ init: noteTones }), page = await session.openTool('timer');
      await page.fill(widget + ' input', '0.03');
      await page.click('[data-start]');
      await goTo(page, '#/tool/word-counter');
      await says(page, /^Countdown Timer: time’s up\.$/, '#notice');
      await goTo(page, '#/tool/timer');
      await page.fill(widget + ' input', '5');
      await page.click('[data-start]');
      await goTo(page, '#/tool/word-counter');
      await new Promise((done) => setTimeout(done, 3500));
      await goTo(page, '#/tool/timer');
      const face = () => page.textContent('.clock-face'), first = await face();
      await page.waitForFunction((text) => document.querySelector('.clock-face').textContent !== text, first, { timeout: 5000 }).catch(() => assert.fail(`the timer stands still at ${first}`));
    },
  },
  {
    tool: 'pomodoro-timer',
    name: 'each timer, the stopwatch and the interval timer are found again as they were left, and a reload asks first',
    async run({ open }) {
      const session = await open(), { page, log } = session;
      const face = () => page.textContent('.clock-face');
      await session.openTool('pomodoro-timer');
      await page.fill(widget + ' input', '30');
      await page.click('[data-start]');
      await goTo(page, '#/tool/stopwatch');
      await page.click('[data-start]');
      await page.waitForFunction(() => document.querySelector('.clock-face').textContent === '00:00:01');
      await page.click('[data-lap]');
      await goTo(page, '#/tool/interval-timer');
      await says(page, /^The stopwatch goes on/, '#notice');
      await page.fill('[data-work]', '500');
      await page.click('[data-start]');
      await goTo(page, '#/tool/pomodoro-timer');
      await page.waitForFunction(() => /^00:29:5\d$/.test(document.querySelector('.clock-face')?.textContent));
      // A paused timer waits.
      await page.click('[data-pause]');
      const paused = await face();
      await goTo(page, '#/tool/interval-timer');
      await page.waitForFunction(() => /^Work 4\d\ds$/.test(document.querySelector('.clock-face')?.textContent));
      await page.click('[data-reset]');
      await goTo(page, '#/tool/pomodoro-timer');
      await page.waitForSelector('[data-break]');
      assert.equal(await face(), paused);
      await goTo(page, '#/tool/stopwatch');
      await page.waitForFunction(() => /^00:00:(0[2-9]|[1-5]\d)$/.test(document.querySelector('.clock-face')?.textContent));
      assert.equal(await page.locator(widget + ' li').count(), 1, 'The lap is still there');
      const before = log.filter((line) => line.startsWith('dialog')).length;
      await page.reload();
      assert.equal(log.filter((line) => line.startsWith('dialog beforeunload')).length, before + 1, 'The browser asks');
      await page.waitForSelector('[data-lap]');
      assert.equal(await face(), '00:00:00');
    },
  },
  {
    tool: 'countdown-timer',
    name: 'a countdown shows the whole time at first and 0 only at its end',
    async run({ open }) {
      const session = await open();
      for (const tool of ['timer', 'countdown-timer', 'pomodoro-timer']) {
        const page = await session.openTool(tool);
        await page.fill(widget + ' input', '0.05');
        await page.evaluate(() => {
          const face = document.querySelector('.clock-face'), status = document.querySelector('#tool-widget [role=status]');
          window.shown = [];
          new MutationObserver(() => { const now = face.textContent + ' ' + status.textContent; if (window.shown.at(-1) !== now) window.shown.push(now); }).observe(face.parentElement, { childList: true, subtree: true, characterData: true });
        });
        await page.click('[data-start]');
        await says(page, /^Time’s up\.$/);
        const shown = await page.evaluate(() => window.shown);
        assert.equal(shown.at(-1), '00:00:00 Time’s up.', tool);
        assert.ok(!shown.includes('00:00:00 '), `${tool}: ${shown}`);
        assert.ok(shown.includes('00:00:03 ') && shown.includes('00:00:01 '), `${tool}: ${shown}`);
      }
    },
  },
  {
    tool: 'metronome',
    name: 'the beats are even and as fast as the number says, and a new tempo is taken over while it runs',
    async run({ open }) {
      const session = await open({ init: noteTones }), page = await session.openTool('metronome');
      const heard = async (count) => { await page.waitForFunction((count) => window.tones.filter(({ at }) => at < window.audio?.currentTime).length >= count, count); return tones(page); };
      const even = (list, tempo) => list.slice(1).forEach((at, i) => assert.ok(Math.abs(at - list[i] - 60 / tempo) < 1e-6, `${tempo}: ${at - list[i]} seconds, not ${60 / tempo}`));
      await page.fill(widget + ' input', '290');
      await page.click('[data-start]');
      // On a busy computer the first beat comes late, because the sound clock has gone past its time already.
      const fast = (await heard(12)).slice(1);
      even(fast, 290);
      // Typed, without Enter
      await page.fill(widget + ' input', '130');
      await page.waitForFunction(() => document.querySelector('.clock-face').textContent === '130 BPM');
      const begin = await page.evaluate(() => window.audio.currentTime);
      even((await heard((await tones(page)).length + 4)).filter((at) => at > begin), 130);
      // One step with the arrow key
      await page.press(widget + ' input', 'ArrowUp');
      await page.waitForFunction(() => document.querySelector('.clock-face').textContent === '131 BPM');
      const count = (await tones(page)).length, list = (await heard(count + 4)).slice(1);
      even(list.slice(-3), 131);
      list.slice(1).forEach((at, i) => assert.ok(at - list[i] > 0.2 && at - list[i] < 0.47, `A gap of ${at - list[i]} seconds`));
      await page.click('[data-pause]');
      const silent = await page.evaluate(() => window.tones.length);
      await page.waitForFunction((time) => window.audio.currentTime > time, await page.evaluate(() => window.audio.currentTime + 1));
      assert.equal(await page.evaluate(() => window.tones.length), silent);
      assert.equal(silent, (await tones(page)).length, 'Nothing is left to sound');
    },
  },

  // ---- Sound, recordings and photos
  {
    tool: 'noise-mixer',
    name: 'the mixer starts audible, says when every slider is at 0, and its noise goes on evenly where it repeats',
    async run({ open }) {
      const session = await open({ init: () => {
        window.sounds = [];
        const { start } = AudioBufferSourceNode.prototype;
        AudioBufferSourceNode.prototype.start = function (...rest) { window.sounds.push(this.buffer); return start.apply(this, rest); };
      } });
      const page = await session.openTool('noise-mixer');
      for (let i = 0; i < 12; i++) { await page.click('[data-toggle]'); await page.click('[data-toggle]'); }
      // The step from the end to the start, compared with the largest step inside
      const steps = await page.evaluate(() => window.sounds.map((sound) => {
        const data = sound.getChannelData(0);
        let largest = 0;
        for (let i = 1; i < data.length; i++) largest = Math.max(largest, Math.abs(data[i] - data[i - 1]));
        return Math.abs(data[0] - data.at(-1)) / largest;
      }));
      assert.equal(steps.length, 48);
      const brown = steps.filter((_, i) => i % 4 === 2);
      assert.ok(Math.max(...brown) <= 1.05, `Steps of brown noise: ${brown.map((step) => step.toFixed(2))}`);
      await page.click('[data-toggle]');
      const values = await page.locator('[data-channel]').evaluateAll((sliders) => sliders.map(({ value }) => Number(value)));
      assert.ok(Math.max(...values) >= 20, `Sliders: ${values}`);
      await page.locator('[data-channel=pink]').fill('0');
      await says(page, /^All four are at 0\. Raise a slider/);
      await page.locator('[data-channel=rain]').fill('30');
      await says(page, /^Generated locally/);
    },
  },
  {
    tool: 'noise-mixer',
    name: 'pink noise loses 3 dB with each octave up to the highest tones',
    async run({ open }) {
      const session = await open({ init: () => {
        window.sounds = [];
        const { start } = AudioBufferSourceNode.prototype;
        AudioBufferSourceNode.prototype.start = function (...rest) { window.sounds.push(this.buffer); return start.apply(this, rest); };
      } });
      const page = await session.openTool('noise-mixer');
      for (let i = 0; i < 4; i++) { await page.click('[data-toggle]'); await page.click('[data-toggle]'); }
      // The mean strength around 1000 and 19000 Hz, measured with Goertzel's method in pieces of 1024 samples
      const [low, high] = await page.evaluate(() => [1000, 19000].map((middle) => {
        let sum = 0, count = 0;
        for (const sound of window.sounds.filter((_, i) => i % 4 === 1)) {
          const data = sound.getChannelData(0);
          for (const frequency of [0.94, 0.98, 1.02, 1.06].map((factor) => middle * factor)) {
            const turn = 2 * Math.cos(2 * Math.PI * frequency / sound.sampleRate);
            for (let from = 0; from + 1024 <= data.length; from += 1024) {
              let one = 0, two = 0;
              for (let i = 0; i < 1024; i++) { const next = data[from + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / 1024)) + turn * one - two; two = one; one = next; }
              sum += one * one + two * two - turn * one * two;
              count++;
            }
          }
        }
        return sum / count;
      }));
      const measured = 10 * Math.log10(high / low), wanted = -10 * Math.log10(19);
      assert.ok(Math.abs(measured - wanted) < 0.8, `${measured.toFixed(2)} dB between 1 and 19 kHz, not ${wanted.toFixed(2)}`);
    },
  },
  ...['voice-recorder', 'webcam-recorder', 'screen-recorder'].map((tool) => ({
    tool,
    name: 'a recording has a length, and the player can jump in it',
    async run({ open }) {
      const session = await open({ init: () => {
        // A picture that moves, in place of the screen
        navigator.mediaDevices.getDisplayMedia = async () => {
          const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
          let i = 0;
          setInterval(() => { ctx.fillStyle = `hsl(${i++ * 9} 80% 50%)`; ctx.fillRect(0, 0, 300, 150); }, 40);
          return canvas.captureStream();
        };
      } });
      const page = await session.openTool(tool);
      await page.click('[data-start]');
      await says(page, /^Recording…$/);
      const begin = Date.now();
      await page.waitForTimeout(2500);
      await page.click('[data-stop]');
      const longest = (Date.now() - begin) / 1000 + 1;
      const media = page.locator(widget + ' :is(audio, video)[controls]');
      await media.evaluate((node) => new Promise((done) => { if (node.readyState) done(); else node.onloadedmetadata = done; }));
      const seen = await media.evaluate((node) => [node.duration, node.seekable.end(0)]);
      // Nothing is missing of what was said after "Recording…".
      for (const seconds of seen) assert.ok(seconds > 2.2 && seconds < longest, `The player shows ${seen}`);
      assert.equal(await media.evaluate((node) => new Promise((done) => { node.onseeked = () => done(node.currentTime); node.currentTime = 1; })), 1);
      const download = page.waitForEvent('download');
      await page.click(widget + ' a[download]');
      const { duration } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', await (await download).path()])).format;
      assert.ok(Math.abs(Number(duration) - seen[0]) < 0.01, `ffprobe says ${duration}, the player ${seen[0]}`);
    },
  })),
  ...['voice-recorder', 'audio-suite'].map((tool) => ({
    tool,
    name: 'a recorder says that it records when the browser has begun, not before',
    async run({ open }) {
      // Firefox opens the microphone after start(), and on a busy computer its event `start` came two seconds before the first sound. So
      // there the first piece of the recording counts, which comes after `start`.
      const session = await open({ init: () => {
        const sign = 'mozInnerScreenX' in window ? 'dataavailable' : 'start', { addEventListener } = EventTarget.prototype, held = [];
        MediaRecorder.prototype.addEventListener = function (type, act, ...more) {
          addEventListener.call(this, type, type === sign ? (event) => { held.push(() => act.call(this, event)); window.begin = () => { for (const tell of held.splice(0)) tell(); }; } : act, ...more);
        };
      } });
      const page = await session.openTool(tool), status = page.locator(widget + ' [role=status]').first();
      await page.click(tool === 'audio-suite' ? '[data-record]' : '[data-start]');
      await page.waitForFunction(() => window.begin);
      assert.equal(await status.textContent(), 'Starting the recording…');
      await page.evaluate(() => window.begin());
      assert.match(await status.textContent(), /^Recording…/);
    },
  })),
  {
    tool: 'camera-filters',
    name: 'photos have different names, on the page and in Your Files',
    async run({ open }) {
      const session = await open(), page = await withData(session, 'camera-filters', { preferences: { keepResults: true } });
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
      const links = page.locator(widget + ' a[download]');
      for (let i = 1; i <= 3; i++) { await page.click('[data-capture]'); await links.nth(i - 1).waitFor(); }
      const names = await links.evaluateAll((nodes) => nodes.map(({ download }) => download));
      assert.equal(new Set(names).size, 3, names.join());
      for (const name of names) assert.match(name, /^camera-photo-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(-\d)?\.png$/);
      assert.deepEqual(await links.allTextContents(), names.map((name) => 'Download ' + name));
    },
  },
  {
    tool: 'whiteboard',
    name: 'a picture that the browser cannot save is reported on the page',
    async run({ open }) {
      const session = await open({ init: noPictures });
      let page = await session.openTool('whiteboard');
      await page.click('[data-download]');
      await says(page, /^The board was not downloaded\. The browser could not save a PNG picture/);
      page = await session.openTool('camera-filters');
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
      await page.click('[data-capture]');
      await says(page, /^The photo was not taken\. The browser could not save a PNG picture/);
      page = await session.openTool('webcam-photo');
      await page.click('[data-start]');
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
      await page.click('[data-stop]');
      await says(page, /^The photo was not taken\. The browser could not save a PNG picture/);
      assert.ok(await page.locator('[data-stop]').isEnabled(), 'Take photo can be pressed again');
    },
  },

  // ---- Kanban board
  {
    tool: 'kanban-board',
    name: 'cards move between columns and in their order with the keyboard, and the focus goes with them',
    async run({ open }) {
      const session = await open(), page = await withData(session, 'kanban-board', { kanban: { todo: ['a', 'b', 'c'], doing: ['x'], done: [] } });
      const press = async (key = 'Enter') => page.keyboard.press(key);
      const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
      await page.focus('[data-export]');
      await press('Tab');
      assert.equal(await focused(), 'Delete card a');
      await press('Tab');
      assert.equal(await focused(), 'Move down: a');
      await press();
      assert.deepEqual(await stored(page, 'kanban'), { todo: ['b', 'a', 'c'], doing: ['x'], done: [] });
      assert.equal(await focused(), 'Move down: a');
      await press('Space');
      assert.deepEqual((await stored(page, 'kanban')).todo, ['b', 'c', 'a']);
      await says(page, /^Card moved: To do, 3 of 3\.$/);
      assert.equal(await focused(), 'Move up: a');
      await press();
      assert.deepEqual((await stored(page, 'kanban')).todo, ['b', 'a', 'c']);
      await page.focus('[aria-label="Move to Doing: a"]');
      await press();
      await says(page, /^Card moved: Doing, 2 of 2\.$/);
      assert.equal(await focused(), 'Move to Done: a');
      await press();
      assert.deepEqual(await stored(page, 'kanban'), { todo: ['b', 'c'], doing: ['x'], done: ['a'] });
      assert.equal(await focused(), 'Move to Doing: a');
    },
  },
  {
    tool: 'kanban-board',
    name: 'a dragged card lands where it is dropped',
    async run({ open }) {
      const session = await open(), page = await withData(session, 'kanban-board', { kanban: { todo: ['a', 'b', 'c', 'd'], doing: ['x', 'y'], done: [] } });
      const card = (text) => page.locator('.kanban-card', { hasText: new RegExp(`^${text}\\s*×`) });
      const drag = async (text, target, edge) => {
        const { height } = await target.boundingBox();
        await card(text).dragTo(target, { sourcePosition: { x: 10, y: 10 }, targetPosition: { x: 40, y: edge === 'top' ? 3 : height - 3 } });
      };
      const board = async () => Object.values(await stored(page, 'kanban')).map((texts) => texts.join('')).join(' ');
      await drag('b', card('a'), 'top');
      assert.equal(await board(), 'bacd xy ');
      await drag('d', card('b'), 'top');
      assert.equal(await board(), 'dbac xy ');
      await drag('d', card('a'), 'bottom');
      assert.equal(await board(), 'badc xy ');
      await drag('c', card('y'), 'top');
      assert.equal(await board(), 'bad xcy ');
      await drag('x', page.locator('[data-column-id=done]'), 'bottom');
      assert.equal(await board(), 'bad cy x');
      assert.equal(await page.locator('.drop-above, .drop-below').count(), 0, 'The mark for the place is gone');
    },
  },
  {
    tool: 'kanban-board',
    name: 'long words stay inside cards and lists, on a phone as well',
    async run({ open }) {
      const long = 'Averyveryverylongwordwithoutanybreaks'.repeat(4);
      const session = await open();
      await withData(session, 'snippets', { kanban: { todo: [long] }, countdowns: [{ name: long, at: '2099-01-01T00:00:00.000Z' }], snippets: [{ name: long, body: long }], 'widget:subscriptions': [{ name: long, cost: 1, periodsPerYear: 12, label: 'month' }] });
      for (const [width, height] of [[1280, 800], [390, 844]]) for (const [tool, row] of [['kanban-board', '.kanban-card'], ['countdown-board', '[data-list] .widget-controls'], ['snippets', '.snippet-row'], ['subscriptions-tracker', '.subs-list li']]) {
        await session.page.setViewportSize({ width, height });
        const page = await session.openTool(tool);
        const outside = await page.locator(row).first().evaluate((node) => {
          const right = node.getBoundingClientRect().right, range = document.createRange();
          range.selectNodeContents(node);
          return Math.max(...[...range.getClientRects()].map((rect) => rect.right)) - right;
        });
        assert.ok(outside <= 1, `${tool} at ${width}: ${outside} pixels outside`);
      }
    },
  },

  // ---- Lists
  {
    tool: 'habit-tracker',
    name: 'Enter adds an entry to each list and puts the cursor in its first field',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      const focused = (selector) => page.evaluate((value) => document.activeElement.matches(value), '#tool-widget ' + selector);
      for (const [tool, texts, key, entry] of [
        ['habit-tracker', { '[data-name]': 'Read' }, 'habits', (value) => value.list[0].name === 'Read'],
        ['budget-tracker', { '[data-label]': 'Lunch', '[data-amount]': '12.5' }, 'budget', ([value]) => value.label === 'Lunch' && value.amount === 12.5],
        ['kanban-board', { '[data-card]': 'Read' }, 'kanban', (value) => value.todo.at(-1) === 'Read'],
        ['subscriptions-tracker', { '[data-name]': 'Music', '[data-cost]': '9.99' }, 'widget:subscriptions', ([value]) => value.name === 'Music' && value.cost === 9.99],
        ['countdown-board', { '[data-name]': 'Party', '[data-when]': '2099-01-01T20:00' }, 'countdowns', ([value]) => value.name === 'Party'],
      ]) {
        await session.openTool(tool);
        for (const [field, text] of Object.entries(texts)) await page.fill(field, text);
        await page.keyboard.press('Enter');
        assert.ok(await stored(page, key), `${tool}: nothing was added`);
        assert.ok(entry(await stored(page, key)), `${tool}: ${JSON.stringify(await stored(page, key))}`);
        if (tool !== 'countdown-board') assert.ok(await focused(Object.keys(texts)[0]), `${tool}: the first field has the focus`);
      }
      await session.openTool('snippets');
      await page.fill('[data-name]', 'greeting');
      await page.keyboard.press('Enter');
      await says(page, /^Enter a name and a text\.$/);
      assert.ok(await focused('[data-body]'), 'The empty text has the focus');
      await page.keyboard.type('one');
      await page.keyboard.press('Enter');
      await page.keyboard.type('two');
      assert.equal(await stored(page, 'snippets'), null);
      await page.press('[data-name]', 'Enter');
      assert.deepEqual(await stored(page, 'snippets'), [{ name: 'greeting', body: 'one\ntwo' }]);
      await session.openTool('secure-notes');
      await page.fill('[data-pass]', 'correct horse');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-open]');
      await page.fill('[data-body]', 'secret text');
      await page.fill('[data-title]', 'Bank');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.snippet-row strong');
      assert.equal(await page.textContent('.snippet-row strong'), 'Bank');
    },
  },
  {
    tool: 'flashcards',
    name: 'only the first = or tab of a line separates term and definition',
    async run({ open }) {
      const session = await open(), page = await session.openTool('flashcards');
      await page.fill(widget + ' textarea', 'Search URL = https://example.com/?q=1&lang=en\nJS equality = a==b\nformula\tE=mc^2\nspaced  =  x  =  y\nno definition');
      await page.locator(widget + ' textarea').blur();
      for (const [term, definition] of [['Search URL', 'https://example.com/?q=1&lang=en'], ['JS equality', 'a==b'], ['formula', 'E=mc^2'], ['spaced', 'x  =  y']]) {
        await page.waitForFunction((text) => document.querySelector('.flashcard').textContent === text, term);
        await page.click('.flashcard');
        assert.equal(await page.textContent('.flashcard'), definition);
        await page.click('[data-known]');
      }
    },
  },

  // ---- Single widgets
  {
    tool: 'serial-console',
    name: 'an answer stands on its own line below what was sent, and Enter without a port says what is missing',
    async run({ open }) {
      const session = await open({ init: fakePort }), page = await session.openTool('serial-console');
      const send = async (text) => { await page.fill('[data-send]', text); await page.press('[data-send]', 'Enter'); };
      await send('hello');
      await says(page, /^Not sent\. Connect a port first\.$/);
      assert.equal(await page.inputValue('[data-send]'), 'hello');
      await page.click('[data-connect]');
      await says(page, /^Connected\.$/);
      const log = (text) => page.waitForFunction((wanted) => document.querySelector('.serial-log').textContent.includes(wanted), text).catch(async () => assert.fail(JSON.stringify(await page.textContent('.serial-log'))));
      await send('AT+GMR');
      await log('\n> AT+GMR\nversion:2\r\n');
      await send('AT');
      await log('version:2\r\n\n> AT\nOK');
      await send('AT+GMR');
      await log('OK\n> AT+GMR\nversion:2');
      await page.click('[data-connect]');
      await says(page, /^Not connected\.$/);
      await send('again');
      await says(page, /^Not sent\. Connect a port first\.$/);
    },
  },
  {
    tool: 'm3u-player',
    name: 'each track has one number',
    async run({ open }) {
      const session = await open(), page = await session.openTool('m3u-player');
      await page.fill(widget + ' textarea', '#EXTM3U\n#EXTINF:2,One\na.wav\n#EXTINF:3,Two\nb.wav');
      await page.locator(widget + ' textarea').blur();
      const numbers = await page.locator('.playlist li').evaluateAll((items) => items.map((item) => Number(getComputedStyle(item).listStyleType !== 'none') + (item.textContent.match(/^\d+\. /) ? 1 : 0)));
      assert.deepEqual(numbers, [1, 1]);
    },
  },
  {
    tool: 'world-clock',
    name: 'the chosen time zone is still there after a reload',
    async run({ open }) {
      const session = await open(), page = await session.openTool('world-clock');
      const zone = () => page.inputValue(widget + ' select');
      const own = await zone();
      assert.equal(await page.locator(widget + ' option[value=UTC]').count(), 1);
      await page.selectOption(widget + ' select', 'Asia/Tokyo');
      await page.reload();
      await page.waitForSelector('.clock-face');
      assert.equal(await zone(), 'Asia/Tokyo');
      const [clock, tokyo] = await page.evaluate(() => [document.querySelector('.clock-face').textContent.slice(0, 5), new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo' }).slice(0, 5)]);
      assert.equal(clock, tokyo);
      // A zone that no browser knows any more
      await page.evaluate(() => localStorage.setItem('localkit:widget:world-clock', '"Mars/Olympus"'));
      await page.reload();
      await page.waitForFunction(() => /^\d\d:/.test(document.querySelector('.clock-face')?.textContent));
      assert.equal(await zone(), own);
    },
  },
  {
    tool: 'fake-terminal',
    name: 'cd follows .., ~ and full paths like a shell',
    async run({ open }) {
      const session = await open(), page = await session.openTool('fake-terminal');
      for (const [folder, path] of [['/var/log', '/var/log'], ['..', '/var'], ['~', '/home/ada'], ['documents/', '/home/ada/documents'], ['../music/./new', '/home/ada/music/new'], ['~/pictures', '/home/ada/pictures'], ['../../../../..', '/'], ['etc', '/etc'], ['', '/home/ada']]) {
        for (const line of ['clear', 'cd ' + folder, 'pwd']) { await page.fill('[data-cmd]', line); await page.press('[data-cmd]', 'Enter'); }
        assert.equal((await page.textContent('.terminal-out')).trim().split('\n').at(-1), path, 'cd ' + folder);
      }
    },
  },
  {
    tool: 'emoji-picker',
    name: 'each emoji is there once, and the football is found by all its words',
    async run({ open }) {
      const session = await open(), page = await session.openTool('emoji-picker');
      const shown = async () => (await page.locator('.emoji-grid button').allTextContents()).map((text) => text.trim());
      const all = await shown();
      assert.deepEqual(all.filter((emoji, i) => all.indexOf(emoji) !== i), []);
      for (const word of ['soccer', 'football', 'ball']) {
        await page.fill(widget + ' input', word);
        assert.equal((await shown()).filter((emoji) => emoji === '⚽').length, 1, word);
      }
    },
  },

  // ---- Looks
  {
    tool: 'countdown-board',
    name: 'date and time fields show their whole value, and the color field shows its color',
    async run({ open }) {
      const session = await open();
      for (const [width, height] of [[1280, 800], [390, 844]]) {
        await session.page.setViewportSize({ width, height });
        let page = await session.openTool('countdown-board');
        const [has, needs] = await page.locator('[data-when]').evaluate((node) => { const { width: before } = node.getBoundingClientRect(); node.style.width = 'max-content'; return [before, node.getBoundingClientRect().width]; });
        assert.ok(has >= needs - 1, `${width}: ${has} of ${needs} pixels`);
        page = await session.openTool('whiteboard');
        await page.fill('[data-color]', '#ff0000');
        const picture = (await page.locator('[data-color]').screenshot()).toString('base64');
        const red = await page.evaluate(async (data) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + data;
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }), ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0);
          const { data: pixels } = ctx.getImageData(0, 0, image.width, image.height);
          let count = 0;
          for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 200 && pixels[i + 1] < 60 && pixels[i + 2] < 60) count++;
          return count / (pixels.length / 4);
        }, picture);
        assert.ok(red > 0.3, `${width}: ${Math.round(red * 100)} percent of the color field are red`);
      }
    },
  },
  {
    tool: 'calendar-planner',
    name: 'the field for the note is in view beside the month, and below it on a phone',
    async run({ open }) {
      const session = await open();
      for (const [width, height] of [[1280, 800], [1024, 768], [390, 844]]) {
        await session.page.setViewportSize({ width, height });
        const page = await session.openTool('calendar-planner');
        for (const part of ['[data-note]', '[role=status]']) {
          const { y, height: tall } = await page.locator(`${widget} ${part}`).boundingBox();
          assert.ok(y > 0 && y + tall <= height, `${width} × ${height}: ${part} is at ${y} to ${y + tall}`);
        }
      }
    },
  },
  {
    tool: 'minesweeper',
    name: 'hidden and open cells can be told apart in every theme, and a flag can be read',
    async run({ open }) {
      const session = await open(), page = await session.openTool('minesweeper');
      await page.locator('.mine-cell').nth(40).click();
      await page.locator('.mine-cell:not(.open)').first().click({ button: 'right' });
      for (const theme of ['dark', 'light', 'contrast']) {
        await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
        const [open] = await painted(page, '.mine-cell.open'), [hidden, flag] = await painted(page, '.mine-cell:not(.open)');
        assert.ok(contrast(open, hidden) >= 3, `${theme}: open and hidden ${contrast(open, hidden).toFixed(2)} to 1`);
        assert.ok(contrast(flag, hidden) >= 4.5, `${theme}: flag ${contrast(flag, hidden).toFixed(2)} to 1`);
      }
    },
  },
  {
    tool: 'minesweeper',
    name: 'an easy board fits on a phone, and larger ones can be scrolled',
    async run({ open }) {
      const session = await open(), page = await session.openTool('minesweeper');
      const size = () => page.locator('.mine-grid').evaluate((grid) => ({ hidden: grid.scrollWidth - grid.clientWidth, page: document.documentElement.scrollWidth - innerWidth, cell: grid.querySelector('button').offsetWidth }));
      assert.deepEqual(await size(), { hidden: 0, page: 0, cell: 34 }, 'desktop');
      await page.setViewportSize({ width: 390, height: 844 });
      const { hidden, page: beside, cell } = await size();
      assert.deepEqual([hidden, beside], [0, 0], 'pixels outside the board and the page');
      assert.ok(cell >= 24, `a cell is ${cell} pixels wide`);
      await page.selectOption('[data-diff]', '16,30,99');
      const large = await size();
      assert.ok(large.hidden > 100 && large.page === 0 && large.cell === 34, JSON.stringify(large));
    },
  },
];
