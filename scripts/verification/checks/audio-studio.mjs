// Audio Studio, and the Audio and Video Trim Studios.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { roomForFile, until } from '../browser.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);

// A 16-bit WAV file. `sample(time, index)` returns the values of all channels.
function wav(name, seconds, sample, rate = 44100) {
  const frames = Math.round(seconds * rate), count = [sample(0, 0)].flat().length, buffer = Buffer.alloc(44 + frames * count * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * count * 2, 4);
  buffer.write('WAVEfmt ', 8);
  [[16, 16, 4], [1, 20, 2], [count, 22, 2], [rate, 24, 4], [rate * count * 2, 28, 4], [count * 2, 32, 2], [16, 34, 2]].forEach(([value, at, size]) => buffer.writeUIntLE(value, at, size));
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * count * 2, 40);
  for (let i = 0; i < frames; i++) [sample(i / rate, i)].flat().forEach((value, channel) => buffer.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value * 32768))), 44 + (i * count + channel) * 2));
  return { name, mimeType: 'audio/wav', buffer };
}
const tone = (level, hz = 440) => (time) => level * Math.sin(2 * Math.PI * hz * time);
const flat = (level) => () => level;
const both = (sample) => (time, i) => [sample(time, i), sample(time, i)];
// The channels of a 16-bit WAV file with values from -1 to 1.
function samplesOf(bytes) {
  const count = bytes.readUInt16LE(22), frames = (bytes.length - 44) / 2 / count;
  return Array.from({ length: count }, (_, channel) => Float32Array.from({ length: frames }, (_, i) => bytes.readInt16LE(44 + (i * count + channel) * 2) / 32768));
}
const peak = (data, from = 0, to = data.length) => data.slice(from, to).reduce((most, value) => Math.max(most, Math.abs(value)), 0);
// The peak of each quarter of a second.
const quarters = (data) => Array.from({ length: Math.floor(data.length / 11025) }, (_, i) => peak(data, i * 11025, (i + 1) * 11025));

const status = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, words, timeout = 60000) =>
  page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('#tool-widget [role=status]')?.textContent), [words.source, words.flags], { timeout })
    .catch(async () => assert.fail(`The Studio says "${await status(page)}" instead of ${words}`));
const click = (page, selector) => page.locator('#tool-widget ' + selector).first().evaluate((node) => node.click());
const choose = (page, action) => click(page, `[data-menu-action="${action}"]`);
const setField = (page, selector, value, events = ['input', 'change']) =>
  page.locator('#tool-widget ' + selector).first().evaluate((field, [next, names]) => {
    if (field.type === 'checkbox') field.checked = next; else field.value = next;
    names.forEach((name) => field.dispatchEvent(new Event(name, { bubbles: true })));
  }, [value, events]);
const fieldOf = (page, selector) => page.locator('#tool-widget ' + selector).first().inputValue();
const add = async (page, ...files) => {
  const before = await page.locator('[data-track-row]').count();
  await page.locator('[data-add-tracks]').setInputFiles(files);
  await page.waitForFunction((count) => document.querySelectorAll('[data-track-row]').length === count, before + files.length);
};
const studio = async (open, options, ...files) => {
  const session = await open(options), page = await session.openTool('audio-suite');
  if (files.length) await add(page, ...files);
  return { session, page };
};
const bytesOf = (link) => link.evaluate(async (anchor) => {
  const reader = new FileReader(), blob = await (await fetch(anchor.href)).blob();
  await new Promise((resolve) => { reader.onload = resolve; reader.readAsDataURL(blob); });
  return reader.result.slice(reader.result.indexOf(',') + 1);
}).then((text) => Buffer.from(text, 'base64'));
const exported = async (page, format = 'wav') => {
  await page.evaluate(() => document.querySelectorAll('[data-export-link] a').forEach((link) => link.remove()));
  await choose(page, 'exp:' + format);
  await page.locator('[data-export-link] a').waitFor({ state: 'attached', timeout: 60000 }).catch(async () => assert.fail('No file: ' + await page.locator('[data-export-status]').textContent()));
  return bytesOf(page.locator('[data-export-link] a'));
};
const mix = async (page) => samplesOf(await exported(page));
const undoButtons = (page) => page.evaluate(() => ['undo', 'redo'].map((name) => document.querySelector(`[data-${name}-btn]`)).map((button) => !button.disabled && !button.hasAttribute('aria-disabled')));
const noFiles = (page) => page.waitForFunction(() => /"tracks":\[\{/.test(Object.entries(localStorage).find(([key]) => /autosave-audio/.test(key))?.[1] || ''));
const reload = async (page) => {
  await wait(300);
  await noFiles(page);
  await wait(1500);
  await page.reload();
  await says(page, /^Restored/);
};
const waveBox = (page, index = 0) => page.locator(`canvas[data-wave="${index}"]`).boundingBox();
const drag = async (page, from, to, { index = 0, y = 32 } = {}) => {
  await page.locator(`canvas[data-wave="${index}"]`).scrollIntoViewIfNeeded();
  const box = await waveBox(page, index), at = (x) => box.x + (x < 0 ? box.width + x : x);
  await page.mouse.move(at(from), box.y + y);
  await page.mouse.down();
  const part = await page.locator(`canvas[data-wave="${index}"]`).getAttribute('data-drag');
  if (to !== undefined) await page.mouse.move(at(to), box.y + y, { steps: 4 });
  await page.mouse.up();
  return part;
};
// Columns of a waveform that are bright more than a few pixels from the middle line.
const brightColumns = (page, index = 0) => page.evaluate((i) => {
  const canvas = document.querySelector(`canvas[data-wave="${i}"]`), { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height), columns = [];
  for (let x = 3; x < width - 3; x++) { const at = (Math.round(height / 2 - 6) * width + x) * 4; if (data[at] > 180 && data[at + 1] > 200) columns.push(x); }
  return columns;
}, index);
// Counts the sounds that play aloud.
const countSounds = () => {
  window.sounds = new Set();
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...values) {
    if (this.context instanceof AudioContext) { window.sounds.add(this); this.addEventListener('ended', () => window.sounds.delete(this)); }
    return start.apply(this, values);
  };
};
const playing = (page) => page.evaluate(() => [...window.sounds].filter((source) => source.context.state === 'running').length);
// Notes every microphone stream. The question for it takes `delay` ms.
const watchMicrophone = (delay) => `
  window.streams = [];
  const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (options) => {
    await new Promise((resolve) => setTimeout(resolve, ${delay}));
    const stream = await ask(options);
    window.streams.push(stream);
    return stream;
  };`;
const microphones = (page) => page.evaluate(() => window.streams.map((stream) => stream.getTracks()[0].readyState));
const leave = async (page) => {
  await page.evaluate(() => { location.hash = '#/browse'; });
  await page.waitForFunction(() => !document.querySelector('.audio-studio'));
};
const inFolder = async (use) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-audio-'));
  try { return await use(folder); } finally { await rm(folder, { recursive: true }); }
};
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 2 ** 28 });

const trimmer = async (open, file, tool = 'audio-trim-widget') => {
  const session = await open(), page = await session.openTool(tool);
  await page.locator('[data-file]').setInputFiles(file);
  await says(page, /^Loaded/);
  return page;
};
const slide = (page, name, value) => page.locator(`[data-${name}]`).evaluate((slider, at) => { slider.focus(); slider.value = at; slider.dispatchEvent(new Event('input', { bubbles: true })); }, value);
const labels = async (page) => [await page.locator('[data-start-label]').textContent(), await page.locator('[data-end-label]').textContent()];
const trimmed = async (page) => {
  await page.locator('[data-export]').click();
  await says(page, /^Trim exported/, 60000);
  return bytesOf(page.locator('[data-output] a'));
};

export const checks = [
  {
    tool: 'audio-suite',
    name: 'LK-058 Normalize is a visible switch and does not change tracks added after Clear tracks',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('quiet.wav', 1, both(tone(0.01))));
      await choose(page, 'normalize');
      await wait(1500);
      near(peak((await mix(page))[0]), 10 ** (-1 / 20), 0.002, 'quiet file');
      await choose(page, 'clear');
      await add(page, wav('normal.wav', 1, both(tone(0.8))));
      near(peak((await mix(page))[0]), 0.8, 0.002, 'the new file');
      const control = page.locator('#tool-widget input[type=checkbox][data-normalize]');
      assert.equal(await control.isVisible(), true);
      assert.equal(await control.isChecked(), false);
      // A louder track added later: the gain follows.
      await control.evaluate((node) => node.click());
      assert.equal(await page.locator('[data-master-volume]').isDisabled(), true);
      await add(page, wav('more.wav', 1, both(tone(0.8))));
      near(peak((await mix(page))[0]), 10 ** (-1 / 20), 0.002, 'both files');
      await reload(page);
      assert.equal(await control.isChecked(), true);
      await control.evaluate((node) => node.click());
      assert.equal(await page.locator('[data-master-volume]').isDisabled(), false);
      near(peak((await mix(page))[0]), 1, 0.001, 'without Normalize');
      assert.match(await status(page), /4\.1 dB too loud/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-058 Play mix has the level of the export',
    async run({ open }) {
      const { page } = await studio(open, { init: () => {
        const start = AudioBufferSourceNode.prototype.start, connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (to, ...rest) { if (this instanceof AudioBufferSourceNode && to instanceof GainNode) this.level = to; return connect.call(this, to, ...rest); };
        AudioBufferSourceNode.prototype.start = function (...values) { if (this.context instanceof AudioContext) window.played = this; return start.apply(this, values); };
      } }, wav('quiet.wav', 1, both(tone(0.05))));
      await choose(page, 'normalize');
      await wait(1500);
      await choose(page, 'play');
      await says(page, /^Playing/);
      const heard = await page.evaluate(() => window.played.buffer.getChannelData(0).reduce((most, value) => Math.max(most, Math.abs(value)), 0) * window.played.level.gain.value);
      near(heard, 10 ** (-1 / 20), 0.003, 'peak while playing');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-355 Normalize finds a peak of one sample',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('click.wav', 1, (time, i) => { const value = i === 20001 ? 0.9 : 0.05 * Math.sin(2 * Math.PI * 440 * time); return [value, value]; }));
      await choose(page, 'normalize');
      await wait(1500);
      near(peak((await mix(page))[0]), 10 ** (-1 / 20), 0.002, 'peak');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-348 the edges of a long clip can be caught within 8 pixels, and those of a short one leave its middle free',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('long.wav', 240, flat(0.1), 8000));
      const parts = {};
      for (const x of [1, 4, 7, 14, -14, -7, -4, -1]) parts[x] = await drag(page, x);
      assert.deepEqual(parts, { 1: 'start', 4: 'start', 7: 'start', 14: 'move', '-14': 'move', '-7': 'end', '-4': 'end', '-1': 'end' });
      const box = await waveBox(page);
      await page.mouse.move(box.x + box.width - 5, box.y + 30);
      assert.equal(await page.locator('canvas[data-wave]').evaluate((node) => getComputedStyle(node).cursor), 'ew-resize');
      await page.mouse.move(box.x + box.width / 2, box.y + 30);
      assert.equal(await page.locator('canvas[data-wave]').evaluate((node) => getComputedStyle(node).cursor), 'grab');
      await drag(page, -4, -box.width / 2);
      near(Number(await fieldOf(page, '[data-trim-end]')), 120, 2.5, 'trim end');
      assert.equal(await fieldOf(page, '[data-offset]'), '0');
      // A clip of half a second.
      await choose(page, 'clear');
      await add(page, wav('short.wav', 0.5, flat(0.1)));
      await setField(page, '[data-view-window]', '30');
      const width = (await waveBox(page)).width / 60;
      assert.equal(await drag(page, width / 2), 'move');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-349 a click on a waveform is no step for Undo and keeps Redo',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('one.wav', 4, flat(0.1)));
      await setField(page, '[data-gain]', '-6');
      await choose(page, 'undo');
      assert.deepEqual(await undoButtons(page), [true, true]);
      await drag(page, 200);
      assert.deepEqual(await undoButtons(page), [true, true]);
      await choose(page, 'redo');
      assert.equal(await fieldOf(page, '[data-gain]'), '-6');
      for (let i = 0; i < 3; i++) await drag(page, 200);
      await drag(page, 200, 260);
      assert.notEqual(await fieldOf(page, '[data-offset]'), '0');
      await choose(page, 'undo');
      assert.match(await status(page), /^Undo: Move clip/);
      assert.deepEqual([await fieldOf(page, '[data-offset]'), await fieldOf(page, '[data-gain]')], ['0', '-6']);
      await choose(page, 'undo');
      assert.equal(await fieldOf(page, '[data-gain]'), '0');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-350 pressing Record twice opens one microphone, and Stop turns it off',
    async run({ open }) {
      const { page } = await studio(open, { init: watchMicrophone(150) });
      await click(page, '[data-record]');
      await click(page, '[data-record]');
      await page.waitForFunction(() => document.querySelector('[data-record]').textContent === 'Stop recording');
      await wait(700);
      assert.deepEqual(await microphones(page), ['live']);
      await click(page, '[data-record]');
      await page.waitForSelector('[data-track-row]');
      assert.deepEqual(await microphones(page), ['ended']);
      assert.equal(await fieldOf(page, '[data-track-name]'), 'Recording 1');
      await click(page, '[data-record]');
      await page.waitForFunction(() => window.streams.length === 2 && document.querySelector('[data-record]').textContent === 'Stop recording');
      await leave(page);
      // The recorder says a moment later that it has ended. The microphone stays on until then, because Safari would lose the last part.
      await until(() => microphones(page), (states) => states.join() === 'ended,ended', 'both microphones are off', 5000);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-350 a microphone that is allowed after leaving is turned off at once',
    async run({ open }) {
      const { page } = await studio(open, { init: watchMicrophone(1200) });
      await click(page, '[data-record]');
      await leave(page);
      await page.waitForFunction(() => window.streams.length);
      await wait(300);
      assert.deepEqual(await microphones(page), ['ended']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-351 every move of an EQ or pan slider is one step for Undo',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('one.wav', 1, flat(0.1)));
      for (const value of ['3', '7', '14']) await setField(page, '[data-eq="low"]', value, ['input']);
      await setField(page, '[data-eq="low"]', '14', ['change']);
      for (const value of ['-20', '-100']) await setField(page, '[data-pan]', value, ['input']);
      await setField(page, '[data-pan]', '-100', ['change']);
      const read = async () => [await fieldOf(page, '[data-eq="low"]'), await page.locator('[data-eq-value="low"]').textContent(), await fieldOf(page, '[data-pan]'), await page.locator('[data-track-row]').count()];
      assert.deepEqual(await read(), ['14', '14', '-100', 1]);
      await choose(page, 'undo');
      assert.match(await status(page), /^Undo: Pan/);
      assert.deepEqual(await read(), ['14', '14', '0', 1]);
      await choose(page, 'undo');
      assert.match(await status(page), /^Undo: EQ/);
      assert.deepEqual(await read(), ['0', '0', '0', 1]);
      await choose(page, 'redo');
      assert.deepEqual(await read(), ['14', '14', '0', 1]);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-352 fades longer than the clip meet in the middle',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('flat.wav', 3, both(flat(0.5))));
      for (const preset of ['2', '5']) {
        await click(page, `[data-fade-preset="${preset}"]`);
        const [data] = await mix(page);
        for (const time of [0.1, 0.5, 1, 1.4, 1.6, 2, 2.5, 2.9]) near(data[Math.round(time * 44100)], 0.5 * Math.min(time, 3 - time) / 1.5, 0.001, `${preset}s fades at ${time} s`);
      }
      await setField(page, '[data-fade-in]', '4');
      await setField(page, '[data-fade-out]', '2');
      const [data] = await mix(page);
      for (const time of [0.1, 1, 1.9, 2.1, 2.5]) near(data[Math.round(time * 44100)], 0.5 * Math.min(time / 2, 3 - time), 0.001, `4 s and 2 s at ${time} s`);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-353 a mono file is exported as it is, before and after a reload',
    async run({ open }) {
      const file = wav('mono.wav', 1, tone(0.5)), source = samplesOf(file.buffer)[0];
      const { page } = await studio(open, {}, file);
      const same = async (label) => {
        const channels = await mix(page);
        assert.equal(channels.length, 2);
        for (const data of channels) {
          assert.equal(data.length, source.length, label);
          assert.ok(data.every((value, i) => value === source[i]), `${label}: peak ${peak(data)} instead of ${peak(source)}`);
        }
      };
      await same('first export');
      await reload(page);
      await same('after a reload');
    },
  },
  {
    tool: 'audio-suite',
    name: 'gain, pan, trim, speed, reverse, offset and mute of an export agree with a calculation',
    async run({ open }) {
      const sound = (time, i) => [0.4 * Math.sin(2 * Math.PI * 313 * time + 0.5), ((i % 4410) / 4410 - 0.5) * 0.3];
      const { page } = await studio(open, {}, wav('stereo.wav', 2, sound));
      const compare = async (expected, label, tolerance = 0.0004) => {
        const channels = await mix(page), length = expected.length;
        assert.ok(Math.abs(channels[0].length - length) <= 1, `${label}: ${channels[0].length} samples instead of ${length}`);
        let worst = 0, at = 0;
        for (let i = 2; i < length - 2; i++) for (const c of [0, 1]) { const error = Math.abs(channels[c][i] - Math.max(-1, Math.min(1, expected(i)[c]))); if (error > worst) [worst, at] = [error, i]; }
        assert.ok(worst <= tolerance, `${label}: off by ${worst} at sample ${at}`);
      };
      const of = (length, value) => Object.defineProperty((i) => value(i), 'length', { value: length });
      const at = (i) => sound(i / 44100, i);
      // Where trimming cut into the sound, 3 ms of fade, 132 samples, keep it from clicking.
      const edge = (i, length) => (values) => values.map((value) => value * Math.min(1, i / 132, (length - i) / 132));
      await compare(of(88200, at), 'unchanged', 0.00002);
      await setField(page, '[data-gain]', '-6');
      const gain = 10 ** (-6 / 20);
      await compare(of(88200, (i) => at(i).map((value) => value * gain)), 'gain');
      await setField(page, '[data-pan]', '50');
      const angle = 0.5 * Math.PI / 2;
      const panned = ([left, right]) => [left * Math.cos(angle) * gain, (right + left * Math.sin(angle)) * gain];
      await compare(of(88200, (i) => panned(at(i))), 'pan');
      await setField(page, '[data-pan]', '0');
      await setField(page, '[data-gain]', '0');
      await setField(page, '[data-trim-start]', '0.5');
      await setField(page, '[data-trim-end]', '1.5');
      await compare(of(44100, (i) => edge(i, 44100)(at(i + 22050))), 'trim', 0.00005);
      await setField(page, '[data-reverse]', true);
      await compare(of(44100, (i) => edge(i, 44100)(at(66149 - i))), 'reverse', 0.00005);
      await setField(page, '[data-offset]', '0.25');
      await compare(of(55125, (i) => (i < 11025 ? [0, 0] : edge(i - 11025, 44100)(at(66149 - (i - 11025))))), 'offset', 0.00005);
      await setField(page, '[data-offset]', '0');
      await setField(page, '[data-reverse]', false);
      await setField(page, '[data-speed]', '2');
      const [fast] = await mix(page);
      assert.equal(fast.length, 22050);
      near(peak(fast), 0.4, 0.002, 'speed');
      await setField(page, '[data-mute]', true);
      assert.equal(peak((await mix(page))[0]), 0);
      assert.match(await status(page), /silent/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-354 pressing Play twice plays once, Stop ends it, also while the mix is prepared',
    async run({ open }) {
      const { page } = await studio(open, { init: countSounds }, wav('long.wav', 200, flat(0.01), 8000));
      const twice = () => page.evaluate(() => { const button = document.querySelector('[data-play]'); button.click(); button.click(); });
      await twice();
      await says(page, /^Playing/);
      await wait(1500);
      assert.equal(await playing(page), 1);
      await choose(page, 'stop');
      await wait(300);
      assert.equal(await playing(page), 0);
      await choose(page, 'play');
      await page.evaluate(() => { document.querySelector('[data-stop]').disabled = false; });
      await click(page, '[data-stop]');
      await wait(2500);
      assert.equal(await playing(page), 0, 'stopped while preparing');
      assert.deepEqual(await page.evaluate(() => ['play', 'stop'].map((name) => document.querySelector(`[data-${name}]`).disabled)), [false, true]);
      // Stop and Play at once: the end of the first sound does not end the second.
      await choose(page, 'play');
      await says(page, /^Playing/);
      await choose(page, 'stop');
      await choose(page, 'play');
      await says(page, /^Playing/);
      await wait(500);
      assert.equal(await playing(page), 1);
      assert.equal(await page.locator('[data-stop]').isDisabled(), false);
      await setField(page, '[data-create-template]', 'blank');
      await click(page, '[data-create-go]');
      await wait(300);
      assert.equal(await playing(page), 0, 'after New project');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-354 leaving while the mix is prepared starts no sound',
    async run({ open }) {
      const { page } = await studio(open, { init: countSounds }, wav('long.wav', 200, flat(0.01), 8000));
      await choose(page, 'play');
      await leave(page);
      await wait(3000);
      assert.equal(await playing(page), 0);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-356 a 5.1 file keeps its centre after a reload',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('surround.wav', 1, (time) => [0, 0, 0.5 * Math.sin(2 * Math.PI * 440 * time), 0, 0, 0]));
      near(peak((await mix(page))[0]), 0.5 * Math.SQRT1_2, 0.001, 'before');
      assert.match(await page.locator('.track-head small').textContent(), /6ch/);
      await reload(page);
      assert.match(await page.locator('.track-head small').textContent(), /6ch/);
      for (const data of await mix(page)) near(peak(data), 0.5 * Math.SQRT1_2, 0.001, 'after');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-357 a mix of more than 50 minutes can be encoded as MP3',
    timeout: 120000,
    async run({ open }) {
      const { page, session } = await studio(open, {}, wav('end.wav', 1, tone(0.5), 8000));
      await setField(page, '[data-offset]', '3060');
      // The mix has 587 MB.
      await roomForFile(session.context, 592);
      await choose(page, 'exp:mp3');
      // The encoder has begun. The rest takes too long for this check.
      await page.waitForFunction(() => /Processing media|failed/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 100000 });
      assert.match(await page.locator('[data-export-status]').textContent(), /^Processing media/);
      await page.locator('[data-export-stop]').click();
      await says(page, /^MP3 export stopped/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-357 an MP3 export gives the whole mix, and a failed one names the reason',
    timeout: 90000,
    async run({ open }) {
      const { page, session } = await studio(open, {}, wav('one.wav', 2, both(tone(0.5))));
      const bytes = await exported(page, 'mp3');
      await inFolder(async (folder) => {
        const { writeFile } = await import('node:fs/promises'), path = join(folder, 'mix.mp3');
        await writeFile(path, bytes);
        const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path]));
        assert.deepEqual([info.streams[0].codec_name, info.streams[0].channels, info.streams[0].bit_rate], ['mp3', 2, '192000']);
        near(Number(info.streams[0].duration), 2, 0.06, 'length');
      });
      await session.context.route(/ffmpeg-core.*\.(wasm|js)/, (route) => route.abort());
      await page.reload();
      await says(page, /^Restored/);
      await choose(page, 'exp:mp3');
      await page.waitForFunction(() => /failed/.test(document.querySelector('[data-export-status]')?.textContent));
      assert.match(await page.locator('[data-export-status]').textContent(), /^MP3 export failed\. \S.{9}/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-776 the waveform shows short sounds and both channels',
    async run({ open }) {
      const beeps = 30, every = 3.93;
      const { page } = await studio(open, {}, wav('beeps.wav', 120, (time) => [0, time % every > every - 0.1 ? 0.8 * Math.sin(2 * Math.PI * 440 * time) : 0], 8000));
      const columns = await brightColumns(page);
      const expected = Array.from({ length: beeps }, (_, i) => Math.round(((i + 1) * every - 0.05) / 120 * 900));
      assert.deepEqual(expected.filter((x) => !columns.some((column) => Math.abs(column - x) <= 1)), [], 'beeps that are not drawn');
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-776 a reversed track is drawn backwards, and its edges trim what is heard there',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('first.wav', 5, both((time) => (time < 1 ? 0.5 : 0))));
      const place = async () => { const columns = await brightColumns(page); return [columns[0], columns.at(-1)].map((x) => x / 900 * 5); };
      let [from, to] = await place();
      near(from, 0, 0.05, 'begins'); near(to, 1, 0.05, 'ends');
      await setField(page, '[data-reverse]', true);
      [from, to] = await place();
      near(from, 4, 0.05, 'reversed: begins'); near(to, 5, 0.05, 'reversed: ends');
      // Cuts two seconds from the left, which are the last ones of the file. The rest keeps its place.
      const box = await waveBox(page);
      assert.equal(await drag(page, 2, 2 + box.width * 0.4), 'start');
      near(Number(await fieldOf(page, '[data-trim-end]')), 3, 0.05, 'trim end');
      assert.equal(await fieldOf(page, '[data-trim-start]'), '0');
      const loud = quarters((await mix(page))[0]).map((value) => value > 0.4);
      assert.deepEqual(loud, Array.from({ length: loud.length }, (_, i) => i >= loud.length - 4));
      [from, to] = await place();
      near(from, 4, 0.1, 'trimmed: begins'); near(to, 5, 0.1, 'trimmed: ends');
      assert.equal(await fieldOf(page, '[data-trim-start]'), '0');
      near(Number(await fieldOf(page, '[data-offset]')), 2, 0.05, 'offset');
      assert.equal(await drag(page, -2, -2 - box.width / 5), 'end');
      near(Number(await fieldOf(page, '[data-trim-start]')), 1, 0.05, 'trim start');
      assert.equal(peak((await mix(page))[0]), 0);
    },
  },
  {
    tool: 'audio-suite',
    name: 'LK-777 Master and Mute change the sound while it plays',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('tone.wav', 30, both(tone(0.5)), 16000));
      const meter = () => page.evaluate(() => {
        const canvas = document.querySelector('[data-meter]'), { data } = canvas.getContext('2d').getImageData(0, 9, canvas.width, 1);
        return Array.from({ length: canvas.width }, (_, x) => data[x * 4]).filter((red) => red > 150).length;
      });
      const shows = async (expected, label) => {
        let now = 0;
        for (let i = 0; i < 300; i++) { now = await meter(); if (Math.abs(now - expected) <= 4) return; await wait(100); }
        assert.fail(`${label}: the meter shows ${now} of 180 pixels, not ${expected}`);
      };
      await choose(page, 'play');
      await says(page, /^Playing/);
      await shows(90, 'at first');
      await setField(page, '[data-master-volume]', '50');
      await shows(45, 'at 50%');
      await setField(page, '[data-master-mute]', true);
      await shows(0, 'muted');
      await setField(page, '[data-master-mute]', false);
      await setField(page, '[data-master-volume]', '0');
      await shows(0, 'at 0%');
      await setField(page, '[data-master-volume]', '100');
      await shows(90, 'at the end');
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'LK-687 times can be typed and moved by hundredths of a second in a recording of five minutes',
    async run({ open }) {
      const page = await trimmer(open, wav('five.wav', 300, (time, i) => ((i * 7919) % 32749) / 32749 - 0.5, 8000));
      await page.focus('[data-start]');
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      near(Number(await page.locator('[data-start]').inputValue()) * 300, 0.03, 0.006, 'three steps');
      await page.locator('[data-start-time]').fill('61.23');
      await page.locator('[data-end-time]').fill('63.48');
      const bytes = await trimmed(page);
      assert.deepEqual(await labels(page), ['1:01.23', '1:03.48 (2.25s)']);
      const at = bytes.indexOf('data') + 8, from = 61.23 * 8000;
      assert.equal((bytes.length - at) / 2, 2.25 * 8000);
      for (const i of [0, 1, 9000, 17999]) near(bytes.readInt16LE(at + i * 2) / 32768, (((from + i) * 7919) % 32749) / 32749 - 0.5, 0.0001, 'sample ' + i);
      // An empty field changes nothing, and times stay inside the file.
      await page.locator('[data-end-time]').fill('');
      await page.locator('[data-end-time]').blur();
      assert.equal(await page.locator('[data-end-time]').inputValue(), '63.48');
      await page.locator('[data-end-time]').fill('9999');
      await page.locator('[data-end-time]').blur();
      assert.equal(await page.locator('[data-end-time]').inputValue(), '300');
    },
  },
  {
    tool: 'video-trim-widget',
    name: 'LK-687 a video is cut at typed times',
    timeout: 60000,
    async run({ open, fixtures }) {
      const page = await trimmer(open, join(await fixtures(), 'video.mp4'), 'video-trim-widget');
      await page.locator('[data-start-time]').fill('0.45');
      await page.locator('[data-end-time]').fill('1.25');
      const bytes = await trimmed(page);
      await inFolder(async (folder) => {
        const { writeFile } = await import('node:fs/promises'), path = join(folder, 'trim.mp4');
        await writeFile(path, bytes);
        near(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])), 0.8, 0.06, 'length');
      });
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'LK-961 the length that is shown is the length of the export, with Start at the far end',
    async run({ open }) {
      const page = await trimmer(open, wav('long.wav', 200, tone(0.5), 8000));
      await page.focus('[data-start]');
      await page.keyboard.press('End');
      const shown = await labels(page);
      assert.doesNotMatch(shown[1], /\(0?0\.0s\)/);
      const [start, end] = [Number(await page.locator('[data-start-time]').inputValue()), Number(await page.locator('[data-end-time]').inputValue())];
      const bytes = await trimmed(page);
      near((bytes.length - bytes.indexOf('data') - 8) / 2 / 8000, end - start, 0.001, 'length');
      assert.ok(end - start < 0.1);
      assert.deepEqual(await labels(page), shown);
      await page.focus('[data-end]');
      await page.keyboard.press('Home');
      assert.doesNotMatch((await labels(page))[1], /\(0?0\.0s\)/);
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'LK-962 Play selection plays the new selection after an earlier one was paused, up to its end',
    async run({ open }) {
      const page = await trimmer(open, wav('ten.wav', 10, tone(0.1), 8000));
      const player = () => page.evaluate(() => { const { currentTime, paused } = document.querySelector('[data-preview]'); return { currentTime, paused }; });
      await slide(page, 'end', 0.3);
      await page.click('[data-seek-start]');
      await page.waitForFunction(() => document.querySelector('[data-preview]').currentTime > 0.5);
      await page.evaluate(() => document.querySelector('[data-preview]').pause());
      await slide(page, 'end', 0.7);
      await slide(page, 'start', 0.5);
      await page.click('[data-seek-start]');
      await page.waitForFunction(() => document.querySelector('[data-preview]').currentTime > 5.3);
      const { currentTime, paused } = await player();
      assert.equal(paused, false);
      assert.ok(currentTime < 7, String(currentTime));
      await page.waitForFunction(() => document.querySelector('[data-preview]').paused);
      near((await player()).currentTime, 7, 0.15, 'stops at the end');
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'LK-963 after a file the browser cannot open, nothing of the earlier file can be exported',
    async run({ open }) {
      const page = await trimmer(open, wav('good.wav', 12, tone(0.5), 8000));
      await inFolder(async (folder) => {
        const path = join(folder, 'other.wma');
        ffmpeg('-f', 'lavfi', '-i', 'sine=duration=20', '-c:a', 'wmav2', path);
        await page.locator('[data-file]').setInputFiles(path);
        await says(page, /cannot open other\.wma|Unable to decode/);
        const off = () => page.evaluate(() => ['start', 'end', 'seek-start', 'export'].map((name) => document.querySelector(`[data-${name}]`).disabled));
        assert.deepEqual(await off(), [true, true, true, true]);
        assert.deepEqual(await labels(page), ['0.0s', '0.0s (0.0s)']);
        await page.locator('[data-file]').setInputFiles(wav('next.wav', 6, tone(0.5), 8000));
        await says(page, /^Loaded next/);
        assert.deepEqual(await off(), [false, false, false, false]);
        assert.equal((await labels(page))[1], '6.0s (6.0s)');
      });
    },
  },
  {
    tool: 'audio-suite',
    name: 'a session of version 1.1.0 opens, and its Normalize gain becomes the switch',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('one.wav', 1, both(tone(0.25))));
      await wait(300);
      await noFiles(page);
      await wait(1500);
      await page.goto('about:blank');
      await page.goBack();
      await says(page, /^Restored/);
      await page.evaluate(() => { location.hash = '#/browse'; });
      await wait(1500);
      await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => /autosave-audio$/.test(name)), state = JSON.parse(localStorage[key]);
        const { file, ...track } = state.tracks[0];
        localStorage[key] = JSON.stringify({ tracks: [{ ...track, file, name: 'old', gainDb: 2, trimEnd: 0.5 }], selected: 0, normalizeGain: 3, viewWindow: '30' });
        location.hash = '#/tool/audio-suite';
      });
      await says(page, /^Restored/);
      assert.deepEqual([await fieldOf(page, '[data-track-name]'), await fieldOf(page, '[data-gain]'), await fieldOf(page, '[data-view-window]')], ['old', '2', '30']);
      assert.equal(await page.locator('input[data-normalize]').isChecked(), true);
      const [data] = await mix(page);
      near(peak(data), 10 ** (-1 / 20), 0.002, 'peak');
      assert.equal(data.length, 22050);
    },
  },
];
