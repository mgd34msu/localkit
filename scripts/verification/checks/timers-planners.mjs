import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportedFile } from '../browser.mjs';
import { areas, near } from '../compare.mjs';
import { imageDimensions, pixelData } from '../images.mjs';

const pause = (time) => new Promise((done) => setTimeout(done, time));
const widget = '#tool-widget';
const status = (page) => page.locator(widget + ' [role=status]').first().textContent();
const face = (page) => page.locator(widget + ' .clock-face').first().textContent();
const says = (page, pattern, what = 'message', timeout = 60000) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source, { timeout })
  .catch(async () => assert.fail(`${what}: ${await status(page).catch(() => 'no status')}`));
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
async function withData(session, id, values) {
  await session.page.goto(session.origin + '/healthz');
  await session.page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
  return session.openTool(id);
}
// Opens a tool with the clock and the time zone of another place. The clock then goes on only with page.clock.runFor().
async function at(open, zone, time, id, values = {}) {
  const session = await open({ context: { timezoneId: zone, locale: 'en-US' } });
  await session.page.clock.install({ time: new Date(time) });
  const page = await withData(session, id, values);
  await page.clock.pauseAt(new Date(new Date(time).getTime() + 60000));
  return page;
}
const boxes = (page, selector) => page.locator(selector).evaluateAll((nodes) => nodes.map((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(); }).join(' '));

const setTimer = async (page, work, rest, rounds) => { await page.fill('[data-work]', work); await page.fill('[data-rest]', rest); await page.fill('[data-rounds]', rounds); };

const packageFont = (name) => fileURLToPath(new URL(`../../../node_modules/pdfjs-dist/standard_fonts/${name}`, import.meta.url));
const specimen = async (page) => {
  const { bytes } = await exportedFile(page, () => page.click(widget + ' [data-download]'));
  const [[width, height]] = [imageDimensions(bytes)[0]];
  const pixels = pixelData(bytes);
  let right = 0;
  const rows = new Set();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4] < 128) { right = Math.max(right, x); rows.add(y); }
  const lines = [...rows].filter((y) => !rows.has(y - 1)).length;
  return { width, height, right, lines, bytes };
};
const faces = (page) => page.evaluate(() => [...document.fonts].filter((font) => font.family === 'specimen-font').length);

// A silent sound file of a given length.
function wav(seconds) {
  const size = Math.round(seconds * 8000), bytes = Buffer.alloc(44 + size, 128);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + size, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(size, 40);
  return bytes;
}
const sound = (name, seconds = 30) => ({ name, mimeType: 'audio/wav', buffer: wav(seconds) });
async function playlist(page, text, files) {
  await page.fill(widget + ' textarea', text);
  await page.locator(widget + ' textarea').blur();
  await page.locator(widget + ' input[multiple]').setInputFiles(files);
}
const button = (page) => page.locator(widget + ' [data-playpause]').textContent();
const buttonSays = (page, text, what) => page.waitForFunction((wanted) => document.querySelector('#tool-widget [data-playpause]').textContent === wanted, text).catch(async () => assert.fail(`${what}: the button says ${await button(page)}`));
const nextTrack = (page) => page.click(widget + ' [data-next]');

// No test browser has voices, so this one makes up a list and only notes what it should say.
const voices = () => {
  const voice = (name, lang, more) => ({ name, lang, voiceURI: name, localService: true, default: false, ...more });
  window.voices = [voice('Afrikaans', 'af', { default: true }), voice('Albanian', 'sq'), voice('English (GB)', 'en-GB'), voice('English (US)', 'en-US'), voice('German', 'de-DE')];
  window.spoken = [];
  const say = (utterance, type, error) => setTimeout(() => utterance['on' + type]?.({ type, error, utterance }), 30);
  let speaking = null;
  Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { set(value) { this.chosen = value; }, get() { return this.chosen; } });
  // Safari forgets what is set on `speechSynthesis` itself.
  const own = Object.getPrototypeOf(speechSynthesis);
  own.getVoices = () => window.voices;
  own.speak = (utterance) => { speaking = utterance; window.spoken.push({ voice: utterance.voice?.name, lang: utterance.lang }); };
  own.cancel = () => { if (speaking) say(speaking, 'error', 'interrupted'); speaking = null; };
  window.finish = (error) => { say(speaking, error ? 'error' : 'end', error); speaking = null; };
};

export const checks = [
  {
    tool: 'bubble-level',
    name: 'LK-262 a phone that lies flat is level, and an upright one shows how far it is rolled',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('bubble-level');
      const tilt = async (beta, gamma) => { await page.evaluate(([beta, gamma]) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma })), [beta, gamma]); return status(page); };
      assert.match(await tilt(0, 0), /^Tilt 0° sideways, 0° forward\. Level\.$/);
      assert.match(await tilt(85, -90), /^Tilt 5° sideways, 0° forward\. $/);
      assert.match(await tilt(90, 0), /^Tilt 0° sideways, 0° forward\. Level\.$/);
      assert.match(await tilt(10, 0), /^Tilt 0° sideways, 10° forward\. $/);
      const [bubble] = areas({ size: [280, 280], bytes: await page.locator(widget + ' canvas').evaluate(async (canvas) => [...new Uint8Array(await (await new Promise((done) => canvas.toBlob(done))).arrayBuffer())]).then(Buffer.from) }, '#d3f578', 30, 400);
      near((bubble.top + bubble.bottom) / 2, 140 - (10 / 45) * 280 * 0.34, 2, 'The bubble goes to the raised upper side');
    },
  },
  {
    tool: 'bubble-level',
    name: 'LK-262 without a tilt sensor the tool does not say Level',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await session.openTool('bubble-level');
      assert.match(await status(page), /This needs localhost or HTTPS\./);
      const box = await page.locator(widget + ' canvas').boundingBox();
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.up();
      assert.match(await status(page), /^Tilt 22\.\d° sideways, 0(\.\d)?° forward/);
    },
  },
  {
    tool: 'subscriptions-tracker',
    name: 'LK-266 monthly and yearly totals are right, also for entries that 1.1.0 has stored',
    async run({ open }) {
      const session = await open();
      const old = [['a', 10, 1, 'month'], ['b', 120, 12, 'year'], ['c', 10, 52, 'week'], ['d', 1, 365, 'day']].map(([name, cost, periodsPerYear, label]) => ({ name, cost, periodsPerYear, label }));
      for (const [entry, wanted] of [[old[0], '10.00 per month (120.00 per year)'], [old[1], '10.00 per month (120.00 per year)'], [old[2], '43.33 per month (520.00 per year)'], [old[3], '30.42 per month (365.00 per year)']]) {
        await withData(session, 'subscriptions-tracker', { 'widget:subscriptions': [entry] });
        assert.ok((await status(session.page)).includes(wanted), `${entry.label}: ${await status(session.page)}`);
      }
      const page = await withData(session, 'subscriptions-tracker', { 'widget:subscriptions': old });
      for (const [period, cost] of [['month', 8], ['quarter', 30], ['year', 60], ['week', 2], ['day', 0.5]]) {
        await page.fill('[data-name]', 'new ' + period);
        await page.fill('[data-cost]', String(cost));
        await page.locator('[data-period]').selectOption({ label: period });
        await page.click('[data-add]');
      }
      // 1125 stored, and 96 + 120 + 60 + 104 + 182.50
      assert.match(await status(page), /^9 subscriptions · about 140\.63 per month \(1687\.50 per year\)\.$/);
      await page.fill('[data-name]', 'no cost');
      await page.click('[data-add]');
      assert.equal(await status(page), 'Enter a name and a cost.');
      assert.deepEqual((await stored(page, 'widget:subscriptions')).map(({ periodsPerYear }) => periodsPerYear), [1, 12, 52, 365, 12, 4, 1, 52, 365]);
    },
  },
  {
    tool: 'calendar-planner',
    name: 'LK-267 one click changes the day, and typed notes survive a reload',
    async run({ open }) {
      const page = await at(open, 'America/New_York', '2026-12-05T21:30:00-05:00', 'calendar-planner', { 'widget:calendar-notes': { '2026-12-20': 'from 1.1.0' } });
      const note = page.locator('[data-note]');
      const press = async (day) => {
        const cell = page.locator(`[data-day="2026-12-${day}"]`);
        await cell.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        const { x, y, width, height } = await cell.boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await pause(60);
        await page.mouse.up();
      };
      await press('05');
      await note.click();
      await page.keyboard.type('Note for the 5th');
      await press('12');
      assert.equal(await note.inputValue(), '');
      assert.match(await status(page), /^2026-12-12/);
      await note.click();
      await page.keyboard.type('Note for the 12th');
      await press('20');
      assert.equal(await note.inputValue(), 'from 1.1.0');
      await note.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' and more');
      await page.reload();
      await page.waitForSelector('.cal-day');
      assert.deepEqual(await stored(page, 'widget:calendar-notes'), { '2026-12-20': 'from 1.1.0 and more', '2026-12-05': 'Note for the 5th', '2026-12-12': 'Note for the 12th' });
    },
  },
  {
    tool: 'calendar-planner',
    name: 'LK-267 today is chosen at first, and the marks follow the keyboard and the clock',
    async run({ open }) {
      const page = await at(open, 'America/New_York', '2026-12-05T21:30:00-05:00', 'calendar-planner', { 'widget:calendar-notes': { '2026-12-05': 'Note for the 5th' } });
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.cal-day.selected')].map((node) => node.dataset.day)), ['2026-12-05'], 'Today is not chosen');
      assert.equal(await page.locator('[data-note]').inputValue(), 'Note for the 5th');
      // The keyboard focus stays on the day.
      await page.locator('[data-day="2026-12-12"]').press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.day), '2026-12-12');
      // Midnight passes.
      await page.clock.runFor(3 * 3600000);
      assert.equal(await page.locator('.cal-day.today').getAttribute('data-day'), '2026-12-06');
    },
  },
  {
    tool: 'calendar-planner',
    name: 'LK-267 a note that cannot be stored stays in the box when another day is pressed',
    async run({ open }) {
      const page = await at(open, 'Asia/Tokyo', '2026-12-05T09:00:00+09:00', 'calendar-planner');
      await page.evaluate(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key.includes('calendar')) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, key, value); }; });
      await page.fill('[data-note]', 'keep me');
      await page.click('[data-day="2026-12-12"]');
      assert.match(await status(page), /^The note was not saved\./);
      assert.equal(await page.locator('[data-note]').inputValue(), 'keep me');
    },
  },
  {
    tool: 'flashcards',
    name: 'LK-267 a deck that is being typed survives a reload',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('flashcards');
      await page.locator(widget + ' textarea').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\nPeru = Lima');
      await page.reload();
      await page.waitForSelector('.flashcard');
      assert.match(await page.locator(widget + ' textarea').inputValue(), /Peru = Lima$/);
      assert.match(await status(page), /^1 \/ 6/);
    },
  },
  {
    tool: 'font-specimen',
    name: 'LK-684 the PNG wraps text without spaces',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('font-specimen');
      for (const text of ['天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳云腾致雨露结为霜金生丽水玉出昆冈剑号巨阙珠称夜光', 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnungsentwurf']) {
        await page.fill('[data-text]', text);
        const picture = await specimen(page);
        assert.ok(picture.lines >= 2, `${picture.lines} lines`);
        assert.ok(picture.right < 1165, `Text up to ${picture.right} of 1200 pixels`);
      }
    },
  },
  {
    tool: 'font-specimen',
    name: 'LK-950 line breaks typed in the preview are in the PNG',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('font-specimen');
      await page.locator('[data-file]').setInputFiles(join(await fixtures(), 'font.ttf'));
      await says(page, /^Loaded font\.ttf$/);
      const preview = page.locator('[data-preview]');
      await preview.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('My own heading');
      await page.keyboard.press('Enter');
      await page.keyboard.type('second line');
      const typed = await specimen(page);
      // Two lines of 42 + 14 pixels, and one more for the edges
      assert.equal(typed.height, 168);
      const width = await page.evaluate(() => { const ctx = document.createElement('canvas').getContext('2d'); ctx.font = '42px specimen-font'; return ctx.measureText('My own heading').width; });
      near(typed.right, 40 + width, 6, 'Width of the longest line');
    },
  },
  {
    tool: 'font-specimen',
    name: 'LK-949 text typed in the preview stays when the size changes',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('font-specimen');
      const preview = page.locator('[data-preview]');
      await preview.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('My own heading');
      await page.keyboard.press('Enter');
      await page.keyboard.type('second line');
      await page.locator('[data-size]').press('ArrowRight');
      assert.equal((await preview.innerText()).trimEnd(), 'My own heading\nsecond line');
      assert.equal(await preview.evaluate((node) => node.style.fontSize), '43px');
      assert.equal(await page.locator('[data-text]').inputValue(), 'My own heading\nsecond line');
      // Pasted text comes without its own format.
      await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<b style="font-size:90px">Bold</b>'], { type: 'text/html' }), 'text/plain': new Blob(['Bold'], { type: 'text/plain' }) })]));
      await preview.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+v');
      assert.equal(await preview.locator('b').count(), 0);
      assert.equal(await page.locator('[data-text]').inputValue(), 'Bold');
      await page.fill('[data-text]', 'From the field');
      assert.equal(await preview.innerText(), 'From the field');
    },
  },
  {
    tool: 'font-specimen',
    name: 'LK-951 an earlier font does not stay active',
    async run({ open, fixtures }) {
      const session = await open();
      const page = await session.openTool('font-specimen');
      const plain = await specimen(page);
      await page.locator('[data-file]').setInputFiles(join(await fixtures(), 'font.ttf'));
      await says(page, /^Loaded font\.ttf$/);
      const regular = await specimen(page);
      assert.ok(!regular.bytes.equals(plain.bytes), 'The PNG does not use the font');
      await page.locator('[data-file]').setInputFiles(packageFont('LiberationSans-Bold.ttf'));
      await says(page, /^Loaded LiberationSans-Bold\.ttf$/);
      assert.equal(await faces(page), 1, 'The first font is still there');
      assert.ok(!(await specimen(page)).bytes.equals(regular.bytes));
      // A file that is no font changes nothing.
      await page.locator('[data-file]').setInputFiles({ name: 'bad.ttf', mimeType: 'font/ttf', buffer: Buffer.from('no font') });
      await says(page, /^Could not load that font file\.$/);
      assert.equal(await faces(page), 1);
      await page.evaluate(() => { location.hash = '#/browse'; });
      await page.waitForFunction(() => !document.querySelector('#tool-widget'));
      assert.equal(await faces(page), 0, 'The font stays after leaving');
      await page.evaluate(() => { location.hash = '#/tool/font-specimen'; });
      await page.waitForSelector('[data-preview]');
      assert.ok((await specimen(page)).bytes.equals(plain.bytes), 'The PNG uses a font that the preview does not show');
    },
  },
  {
    tool: 'font-specimen',
    name: 'LK-948 the editable preview has a name and a focus outline',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('font-specimen');
      assert.equal(await page.getByRole('textbox', { name: 'Specimen, editable' }).count(), 1);
      await page.locator('[data-download]').focus();
      await page.keyboard.press('Tab');
      const outline = await page.evaluate(() => { const node = document.activeElement; return [node.hasAttribute('data-preview'), getComputedStyle(node).outlineStyle, getComputedStyle(node).outlineWidth]; });
      assert.deepEqual(outline, [true, 'solid', '2px']);
      // The result text of a tool is editable too.
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await page.locator('.text-output[contenteditable]').first().focus();
      await page.keyboard.press('Shift');
      assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid');
    },
  },
  {
    tool: 'easing-editor',
    name: 'LK-685 the curve belongs to the chosen preset, and a dragged one is called Custom',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('easing-editor');
      const shown = () => page.evaluate(() => [document.querySelector('[data-preset]').selectedOptions[0].textContent, document.querySelector('#tool-widget [data-output]').textContent]);
      assert.deepEqual(await shown(), ['ease', 'cubic-bezier(0.25, 0.10, 0.25, 1.00)']);
      const { x, y, width, height } = await page.locator(widget + ' canvas').boundingBox();
      const to = (px, py) => page.mouse.move(x + (px / 560) * width, y + (py / 320) * height);
      await to(160, 256);
      await page.mouse.down();
      await to(280, 160);
      await page.mouse.up();
      assert.deepEqual(await shown(), ['Custom', 'cubic-bezier(0.50, 0.50, 0.25, 1.00)']);
      await page.locator('[data-preset]').selectOption({ label: 'ease' });
      assert.deepEqual(await shown(), ['ease', 'cubic-bezier(0.25, 0.10, 0.25, 1.00)']);
      await page.locator('[data-preset]').selectOption({ label: 'Custom' });
      assert.deepEqual(await shown(), ['Custom', 'cubic-bezier(0.25, 0.10, 0.25, 1.00)']);
    },
  },
  {
    tool: 'interval-timer',
    name: 'LK-686 a session after a paused one starts at its beginning',
    async run({ open }) {
      const page = await at(open, 'UTC', '2026-03-10T12:00:00Z', 'interval-timer');
      await setTimer(page, '4', '1', '1');
      await page.click('[data-start]');
      await page.clock.runFor(3000);
      await page.click('[data-pause]');
      await page.clock.runFor(5000);
      await page.click('[data-start]');
      assert.equal(await face(page), 'Work 1s', 'Resumed');
      await page.clock.runFor(1500);
      assert.equal(await face(page), 'Done');
      await page.click('[data-start]');
      assert.equal(await face(page), 'Work 4s', 'The next session');
    },
  },
  {
    tool: 'interval-timer',
    name: 'LK-956 a rest of 0 is no rest, and other values are not replaced in silence',
    async run({ open }) {
      const page = await at(open, 'UTC', '2026-03-10T12:00:00Z', 'interval-timer');
      await setTimer(page, '2', '0', '3');
      await page.click('[data-start]');
      await page.clock.runFor(200);
      const seen = [];
      for (let i = 0; i < 6; i++) { seen.push(`${await face(page)} ${(await status(page)).slice(0, 7)}`); await page.clock.runFor(1000); }
      assert.deepEqual(seen, ['Work 2s Round 1', 'Work 1s Round 1', 'Work 2s Round 2', 'Work 1s Round 2', 'Work 2s Round 3', 'Work 1s Round 3']);
      assert.equal(await face(page), 'Done');
      // An empty box gets its first value, and one that cannot be used is reported.
      await setTimer(page, '2', '', '2');
      await page.click('[data-start]');
      assert.equal(await page.locator('[data-rest]').inputValue(), '10');
      await page.clock.runFor(2100);
      assert.equal(await face(page), 'Rest 10s');
      await page.click('[data-reset]');
      await setTimer(page, '-5', '1', '1');
      await page.click('[data-start]');
      assert.equal(await face(page), 'Ready');
    },
  },
  {
    tool: 'm3u-player',
    name: 'LK-690 tracks with Windows paths, %20 and old character sets find their files',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('m3u-player');
      const lines = ['#EXTM3U', 'C:\\Music\\song one.wav', 'file:///home/me/song%20one.wav', 'sub\\song one.wav', '/home/me/song one.wav', 'D:\\K\u00e4se.wav', 'lost.wav'];
      await page.locator(widget + ' input[type=file]').first().setInputFiles({ name: 'old.m3u', mimeType: 'audio/x-mpegurl', buffer: Buffer.from(lines.join('\r\n'), 'latin1') });
      await says(page, /^6 tracks/);
      await page.locator(widget + ' input[multiple]').setInputFiles([sound('song one.wav'), sound('K\u00e4se.wav')]);
      const list = () => page.locator('.playlist button').allTextContents();
      assert.deepEqual(await list(), ['1. song one.wav', '2. song one.wav', '3. song one.wav', '4. song one.wav', '5. K\u00e4se.wav', '6. lost.wav (missing audio)']);
      for (const index of [0, 1, 4]) {
        await page.locator('.playlist button').nth(index).click();
        await buttonSays(page, 'Pause', 'Track ' + (index + 1));
        assert.match(await status(page), /^Playing: /);
      }
      await page.locator(widget + ' input[type=file]').first().setInputFiles({ name: 'new.m3u8', mimeType: 'audio/x-mpegurl', buffer: Buffer.from('\ufeff#EXTM3U\nK\u00e4se.wav', 'utf8') });
      await says(page, /^1 track\./);
      assert.deepEqual(await list(), ['1. K\u00e4se.wav']);
    },
  },
  {
    tool: 'm3u-player',
    name: 'LK-964 Next and automatic play pass over missing tracks, and the button follows the sound',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('m3u-player');
      await page.click('[data-playpause]');
      await pause(200);
      assert.equal(await button(page), 'Play', 'Nothing to play');
      await playlist(page, 'one.wav\nmissing.wav\nthree.wav', [sound('one.wav'), sound('three.wav')]);
      await page.click('[data-playpause]');
      await buttonSays(page, 'Pause', 'Playing');
      await nextTrack(page);
      assert.equal(await status(page), 'Playing: three.wav');
      await page.click('[data-prev]');
      assert.equal(await status(page), 'Playing: one.wav');
      await buttonSays(page, 'Pause', 'Playing again');
      await page.click('[data-playpause]');
      await buttonSays(page, 'Play', 'Paused');
      // Short tracks play to the end of the list.
      await playlist(page, 'one.wav\nmissing.wav\nthree.wav', [sound('one.wav', 0.4), sound('three.wav', 0.4)]);
      await page.locator('.playlist button').first().click();
      await says(page, /^Playing: three\.wav$/, 'Automatic play');
      await says(page, /^The playlist has ended\.$/, 'The end');
      await buttonSays(page, 'Play', 'After the end');
      await page.click('[data-playpause]');
      assert.equal(await status(page), 'Playing: one.wav');
    },
  },
  {
    tool: 'm3u-player',
    name: 'LK-964 two quick presses of Next play the second track, and a file that is no sound leaves the button at Play',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('m3u-player');
      await playlist(page, 'one.wav\nthree.wav\nbad.wav', [sound('one.wav'), sound('three.wav'), { name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('no sound') }]);
      await page.evaluate(() => { const next = document.querySelector('#tool-widget [data-next]'); next.click(); next.click(); });
      await pause(400);
      assert.equal(await status(page), 'Playing: three.wav');
      await nextTrack(page);
      await says(page, /format is unsupported/);
      await buttonSays(page, 'Play', 'A file that is no sound');
    },
  },
  {
    tool: 'emoji-picker',
    name: 'LK-946 the message about no matches goes away when there are matches',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('emoji-picker');
      await page.fill('[data-query]', 'zzz');
      assert.equal(await status(page), 'No emoji match that search.');
      for (const query of ['', 'cat']) {
        await page.fill('[data-query]', query);
        assert.ok(await page.locator('.emoji-grid button').count() > 0);
        assert.equal(await status(page), 'Click an emoji to copy it.');
      }
    },
  },
  {
    tool: 'flexbox-playground',
    name: 'LK-954 every Wrap, Align and Justify value moves the boxes',
    async run({ open }) {
      for (const width of [1280, 1920, 390]) {
        const session = await open({ viewport: { width, height: 900 } });
        const page = await session.openTool('flexbox-playground');
        const look = async (name, value) => { await page.locator(`[data-${name}]`).selectOption(value); return boxes(page, '[data-stage] > *'); };
        const differ = async (name, values, what) => {
          const seen = [];
          for (const value of values) seen.push(await look(name, value));
          assert.equal(new Set(seen).size, values.length, `${what} ${name} at ${width}: ${seen.join(' | ')}`);
          await look(name, values[0]);
        };
        for (const direction of ['row', 'column']) {
          await look('direction', direction);
          await differ('wrap', ['nowrap', 'wrap', 'wrap-reverse'], direction);
          for (const wrap of ['nowrap', 'wrap']) {
            await look('wrap', wrap);
            // In a column, baseline is the same as flex-start.
            await differ('align', ['stretch', 'flex-start', 'center', 'flex-end', ...(direction === 'row' ? ['baseline'] : [])], `${direction} ${wrap}`);
          }
          await differ('justify', ['flex-start', 'center', 'space-between', 'flex-end'], direction + ' wrap');
        }
        await look('direction', 'row');
        await look('wrap', 'nowrap');
        await page.locator('[data-boxes]').evaluate((input) => { input.value = 3; input.dispatchEvent(new Event('input')); });
        await differ('justify', ['flex-start', 'center', 'space-between', 'space-around', 'flex-end'], 'three boxes, nowrap');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await session.close();
      }
    },
  },
  ...[['tap-tempo', '[data-start]'], ['bpm-key-finder', '[data-tap]']].map(([tool, tap]) => ({
    tool,
    name: `LK-955 a pause between two tapping sessions is not a beat in ${tool}`,
    async run({ open }) {
      const page = await at(open, 'UTC', '2026-03-10T12:00:00Z', tool);
      const tapping = async (count) => { for (let i = 0; i < count; i++) { await page.click(tap); await page.clock.runFor(500); } };
      await tapping(6);
      assert.deepEqual([await face(page), await status(page)], ['120 BPM', '6 taps']);
      await page.clock.runFor(5000);
      await tapping(1);
      assert.equal(await status(page), 'Tap again…');
      await tapping(2);
      assert.deepEqual([await face(page), await status(page)], ['120 BPM', '3 taps']);
      await page.click('[data-reset]');
      assert.equal(await face(page), '— BPM');
    },
  })),
  {
    tool: 'countdown-board',
    name: 'LK-957 the prefilled time is the local time of day a week from now',
    async run({ open }) {
      for (const [zone, time, wanted] of [['America/New_York', '2026-07-31T21:30:00-04:00', '2026-08-07T21:30'], ['Asia/Tokyo', '2026-08-01T08:00:00+09:00', '2026-08-08T08:00'], ['America/New_York', '2027-03-10T12:00:00-05:00', '2027-03-17T12:00']]) {
        const page = await at(open, zone, time, 'countdown-board');
        const value = await page.locator('[data-when]').inputValue();
        assert.ok(new Date(value) - new Date(wanted) >= 0 && new Date(value) - new Date(wanted) <= 60000, `${zone}: ${value}, not ${wanted}`);
        await page.click('[data-start]');
        assert.match(await page.locator('[data-list] span').textContent(), /^Trip — (6d 23h|7d 0h) left$/, zone);
      }
    },
  },
  {
    tool: 'countdown-board',
    name: 'LK-958 LK-971 the last day shows hours and minutes, and days are calendar days',
    async run({ open }) {
      const page = await at(open, 'America/New_York', '2027-03-10T11:59:00-05:00', 'countdown-board', { countdowns: [
        { name: 'Soon', at: '2027-03-10T17:40:00.000Z' }, { name: 'Tonight', at: '2027-03-11T01:15:00.000Z' }, { name: 'Trip', at: '2027-03-20T16:00:00.000Z' }, { name: 'Broken', at: 'some day' }] });
      const rows = () => page.locator('[data-list] span').allTextContents();
      assert.deepEqual(await rows(), ['Soon — 40m left', 'Tonight — 8h 15m left', 'Trip — 10d 0h left', 'Broken — the date cannot be read']);
      await page.locator('[data-list] button').nth(1).focus();
      await page.clock.runFor(39 * 60000 + 30000);
      assert.equal((await rows())[0], 'Soon — <1m left');
      await page.clock.runFor(31000);
      assert.equal((await rows())[0], 'Soon — reached');
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('[data-list] button')].indexOf(document.activeElement)), 1, 'The focus moved');
    },
  },
  {
    tool: 'days-until',
    name: 'LK-971 ten days are ten days over a clock change, and the name is stored while it is typed',
    async run({ open }) {
      const page = await at(open, 'America/New_York', '2027-03-10T11:59:00-05:00', 'days-until', { 'widget:days-until': { target: '2027-03-20T12:00', label: 'Trip' } });
      assert.equal(await face(page), '10d 0h 0m 0s');
      const spring = await at(open, 'America/New_York', '2027-03-10T08:59:00-05:00', 'days-until', { 'widget:days-until': { target: '2027-03-20T12:00', label: 'Trip' } });
      assert.deepEqual([await face(spring), await status(spring)], ['10d 3h 0m 0s', 'Trip is in 10 days, 3 hours.']);
      const autumn = await at(open, 'America/New_York', '2026-11-01T11:59:00-05:00', 'days-until', { 'widget:days-until': { target: '2026-11-11T11:30', label: 'Trip' } });
      assert.equal(await face(autumn), '9d 23h 30m 0s');
      await spring.locator('[data-label]').click();
      await spring.keyboard.press('End');
      await spring.keyboard.type(' to Rome');
      await spring.reload();
      await spring.waitForSelector('[data-label]');
      assert.equal(await spring.locator('[data-label]').inputValue(), 'Trip to Rome');
      await spring.fill('[data-target]', '');
      assert.deepEqual([await face(spring), await status(spring)], ['—', 'Set a future date to start the countdown.']);
    },
  },
  {
    tool: 'read-aloud',
    name: 'LK-959 the voice of the browser\'s language is chosen, and a picked one stays',
    async run({ open }) {
      const chosen = (page) => page.locator('[data-voice]').evaluate((select) => select.selectedOptions[0].textContent);
      const speak = async (page) => { await page.click('[data-start]'); return page.evaluate(() => JSON.parse(JSON.stringify(window.spoken.at(-1)))); };
      for (const [locale, name, spoken] of [['en-US', 'English (US) (en-US)', { voice: 'English (US)', lang: 'en-US' }], ['de-AT', 'German (de-DE)', { voice: 'German', lang: 'de-DE' }], ['fr-FR', 'Browser’s choice (fr-FR)', { lang: 'fr-FR' }]]) {
        const session = await open({ init: voices, context: { locale } });
        const page = await session.openTool('read-aloud');
        assert.equal(await chosen(page), name);
        assert.deepEqual(await speak(page), spoken);
        await page.locator('[data-voice]').selectOption({ label: 'Albanian (sq)' });
        await page.evaluate(() => { window.voices.unshift({ name: 'New', lang: 'xx', voiceURI: 'New', localService: true }); speechSynthesis.onvoiceschanged(); });
        assert.equal(await chosen(page), 'Albanian (sq)', 'after the list has changed');
        assert.deepEqual(await speak(page), { voice: 'Albanian', lang: 'sq' });
      }
    },
  },
  {
    tool: 'read-aloud',
    name: 'LK-960 Stop and a second Speak are no failure',
    async run({ open }) {
      const session = await open({ init: voices });
      const page = await session.openTool('read-aloud');
      await page.click('[data-start]');
      await page.click('[data-stop]');
      await pause(150);
      assert.equal(await status(page), 'Stopped.');
      await page.click('[data-start]');
      await page.click('[data-start]');
      await pause(150);
      assert.equal(await status(page), 'Speaking…');
      await page.evaluate(() => window.finish());
      await says(page, /^Finished\.$/);
      await page.click('[data-start]');
      await page.evaluate(() => window.finish('synthesis-failed'));
      await says(page, /^Speech failed in this browser\.$/);
      await page.fill(widget + ' textarea', ' ');
      await page.click('[data-start]');
      assert.equal(await status(page), 'Enter a text to read.');
    },
  },
];
